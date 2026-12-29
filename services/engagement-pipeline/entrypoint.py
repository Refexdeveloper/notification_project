#!/usr/bin/env python3
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("PORT", "8080"))
RUNBOOK = os.environ.get("RUNBOOK_TO_RUN", "06-render-html-report.sh")
DISPATCH_RUNBOOK = "19-dispatch-scheduled-report.sh"
CLOUD_SQL_CONNECTION_NAME = os.environ.get("CLOUD_SQL_CONNECTION_NAME", "")
REPORT_FILE_PATH = os.environ.get("REPORT_FILE_PATH", "")
# Synchronous requests must finish inside the Cloud Run request timeout (1800s).
SYNC_TIMEOUT_SEC = int(os.environ.get("RUNBOOK_TIMEOUT_SEC", "1700"))
# Queued scheduled sends run after the request has returned, so they get a longer budget.
RUN_TIMEOUT_SEC = int(os.environ.get("DISPATCH_TIMEOUT_SEC", "2700"))
FALLBACK_TIMEOUT_SEC = int(os.environ.get("FALLBACK_TIMEOUT_SEC", "600"))
PROXY_CHECK_SEC = int(os.environ.get("PROXY_CHECK_SEC", "30"))
SCHEDULE_ID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)

# Staging tables are shared, so only one runbook may run at a time on this instance.
RUN_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()
CURRENT = {"schedule_id": None, "started_at": None}
PROXY = None
PROXY_LOCK = threading.Lock()
QUEUE_READY = False


def log(msg):
    print(f"[schedule-runner] {msg}", flush=True)


def drain_proxy_output(proc):
    """Read proxy logs so a full pipe cannot freeze Cloud SQL connections."""
    try:
        for line in proc.stdout:
            text = line.rstrip()
            if text:
                print(f"[cloud-sql-proxy] {text}", flush=True)
    except Exception as exc:  # noqa: proxy logging must not stop the runner
        log(f"Cloud SQL proxy log reader stopped: {exc}")


def start_cloud_sql_proxy():
    global PROXY
    if not CLOUD_SQL_CONNECTION_NAME:
        log("No CLOUD_SQL_CONNECTION_NAME set, skipping proxy startup")
        return
    with PROXY_LOCK:
        if PROXY and PROXY.poll() is None:
            try:
                PROXY.terminate()
                PROXY.wait(timeout=5)
            except Exception:
                try:
                    PROXY.kill()
                except Exception:
                    pass
        log(f"Starting Cloud SQL Proxy for {CLOUD_SQL_CONNECTION_NAME} on 127.0.0.1:5432")
        PROXY = subprocess.Popen(
            ["/usr/local/bin/cloud-sql-proxy", "--port", "5432", CLOUD_SQL_CONNECTION_NAME],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        threading.Thread(target=drain_proxy_output, args=(PROXY,), name="proxy-logs", daemon=True).start()
    for _ in range(30):
        try:
            with socket.create_connection(("127.0.0.1", 5432), timeout=1):
                log("Cloud SQL Proxy is ready.")
                return
        except OSError:
            time.sleep(1)
    log("WARNING: Cloud SQL Proxy did not become ready within 30 seconds.")


def base_env():
    env = os.environ.copy()
    env["PGHOST"] = "127.0.0.1"
    env["PGPORT"] = "5432"
    env.setdefault("PGCONNECT_TIMEOUT", "15")
    env.setdefault("REPO_ROOT", "/app")
    return env


def psql(sql, timeout=20):
    env = base_env()
    proc = subprocess.run(
        [
            "psql",
            "host=127.0.0.1 port=5432 dbname=%s user=%s"
            % (env.get("PGDATABASE", "engagement_reporting"), env.get("PGUSER", "postgres")),
            "-v",
            "ON_ERROR_STOP=1",
            "-q",
            "-t",
            "-A",
            "-c",
            sql,
        ],
        env=env,
        text=True,
        capture_output=True,
        timeout=timeout,
    )
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or "psql failed").strip()[:400])
    return (proc.stdout or "").strip()


def proxy_healthy():
    if CLOUD_SQL_CONNECTION_NAME and (PROXY is None or PROXY.poll() is not None):
        return False
    try:
        return psql("SELECT 1", timeout=20) == "1"
    except Exception:
        return False


def proxy_watchdog():
    misses = 0
    while True:
        time.sleep(PROXY_CHECK_SEC)
        proxy_dead = bool(CLOUD_SQL_CONNECTION_NAME) and (PROXY is None or PROXY.poll() is not None)
        if proxy_dead:
            log("Cloud SQL proxy process exited; restarting it")
            start_cloud_sql_proxy()
            misses = 0
            continue
        with STATE_LOCK:
            busy = bool(CURRENT.get("schedule_id"))
        # A slow report query can make SELECT 1 time out. Restarting the proxy
        # then kills the send that is already using PostgreSQL.
        if busy:
            misses = 0
            continue
        if proxy_healthy():
            misses = 0
            continue
        misses += 1
        if misses < 2:
            log("Cloud SQL proxy health check failed; checking again before restart")
            continue
        log("Cloud SQL proxy is not answering; restarting it")
        start_cloud_sql_proxy()
        misses = 0


def ensure_queue_table():
    global QUEUE_READY
    psql(
        """
        CREATE TABLE IF NOT EXISTS engagement_reporting.schedule_runner_job (
          job_id bigserial PRIMARY KEY,
          schedule_id uuid NOT NULL,
          status text NOT NULL,
          extra_env jsonb NOT NULL DEFAULT '{}'::jsonb,
          requested_at timestamptz NOT NULL DEFAULT now(),
          started_at timestamptz,
          finished_at timestamptz,
          detail text
        );
        CREATE UNIQUE INDEX IF NOT EXISTS schedule_runner_job_active_uidx
          ON engagement_reporting.schedule_runner_job (schedule_id)
          WHERE status IN ('queued', 'running');
        """,
        timeout=30,
    )
    QUEUE_READY = True


def recover_interrupted_jobs():
    """A restart must not drop schedules that were accepted but not finished."""
    psql(
        """
        UPDATE engagement_reporting.schedule_runner_job j
        SET status = 'done',
            finished_at = now(),
            detail = 'already delivered before restart'
        WHERE j.status = 'running'
          AND EXISTS (
            SELECT 1
            FROM engagement_reporting.report_run r
            WHERE r.idempotency_key LIKE j.schedule_id::text || '-%'
              AND r.status = 'COMPLETED'
              AND r.completed_at >= j.requested_at
          );
        UPDATE engagement_reporting.schedule_runner_job
        SET status = 'queued',
            started_at = NULL,
            detail = 'requeued after restart'
        WHERE status = 'running';
        """,
        timeout=30,
    )


def prepare_queue():
    for attempt in range(1, 8):
        try:
            ensure_queue_table()
            recover_interrupted_jobs()
            log("Schedule queue is ready")
            return
        except Exception as exc:
            log(f"Schedule queue setup attempt {attempt} failed: {exc}")
            if not proxy_healthy():
                start_cloud_sql_proxy()
            time.sleep(3)
    log("WARNING: schedule queue table is unavailable; scheduled sends cannot be stored")


def queued_ids():
    if not QUEUE_READY:
        return []
    raw = psql(
        """
        SELECT COALESCE(string_agg(schedule_id::text, ',' ORDER BY requested_at), '')
        FROM engagement_reporting.schedule_runner_job
        WHERE status = 'queued'
        """
    )
    return [item for item in raw.split(",") if item]


def enqueue(schedule_id, extra_env):
    if not SCHEDULE_ID_RE.match(schedule_id):
        raise ValueError("schedule_id must be a UUID")
    payload = json.dumps(extra_env or {}).replace("'", "''")
    inserted = psql(
        f"""
        INSERT INTO engagement_reporting.schedule_runner_job (schedule_id, status, extra_env)
        VALUES ('{schedule_id}'::uuid, 'queued', '{payload}'::jsonb)
        ON CONFLICT DO NOTHING
        RETURNING job_id
        """
    )
    position = psql(
        """
        SELECT COUNT(*)::text
        FROM engagement_reporting.schedule_runner_job
        WHERE status IN ('queued', 'running')
        """
    )
    return bool(inserted), int(position or "1")


def claim_next_job():
    raw = psql(
        """
        UPDATE engagement_reporting.schedule_runner_job
        SET status = 'running', started_at = now(), detail = NULL
        WHERE job_id = (
          SELECT job_id
          FROM engagement_reporting.schedule_runner_job
          WHERE status = 'queued'
          ORDER BY requested_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING json_build_object(
          'job_id', job_id,
          'schedule_id', schedule_id,
          'extra_env', extra_env
        )::text
        """
    )
    if not raw:
        return None
    payload = json.loads(raw)
    extra_env = payload.get("extra_env") or {}
    if not isinstance(extra_env, dict):
        extra_env = {}
    return str(payload["job_id"]), str(payload["schedule_id"]), extra_env


def finish_job(job_id, status, detail=""):
    safe = (detail or "").replace("'", "''")[:500]
    psql(
        f"""
        UPDATE engagement_reporting.schedule_runner_job
        SET status = '{status}',
            finished_at = now(),
            detail = '{safe}'
        WHERE job_id = {int(job_id)}
        """
    )


def run_runbook(env, timeout_sec):
    """Run the runbook in its own process group so a timeout kills ingest/render children too."""
    proc = subprocess.Popen(
        ["bash", f"./ops/runbooks/{RUNBOOK}"],
        text=True,
        env=env,
        start_new_session=True,
    )
    try:
        return proc.wait(timeout=timeout_sec), False
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()
        return 124, True


def read_state(state_dir, name):
    path = os.path.join(state_dir, name)
    if not os.path.isfile(path):
        return ""
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        return fh.read().strip()


def dispatch_scheduled(schedule_id, extra_env):
    """Ingest → render → send. On timeout/failure, send the schedule's last snapshot instead."""
    state_dir = tempfile.mkdtemp(prefix="ne-dispatch-")
    delivered = False
    try:
        env = base_env()
        env.update(extra_env)
        env["SCHEDULE_ID"] = schedule_id
        env["DISPATCH_STATE_DIR"] = state_dir
        env["DISPATCH_DEFER_FAILURE_RECORD"] = "true"
        started = time.time()
        rc, timed_out = run_runbook(env, RUN_TIMEOUT_SEC)
        took = int(time.time() - started)
        if rc == 0 or os.path.isfile(os.path.join(state_dir, "sent")):
            log(f"schedule {schedule_id} done in {took}s (exit {rc})")
            return True

        if timed_out:
            notes = "; ".join(line for line in read_state(state_dir, "notes").splitlines() if line)
            reason = f"Live refresh did not finish within {RUN_TIMEOUT_SEC}s"
            if notes:
                reason = f"{notes}; {reason}"
        else:
            reason = read_state(state_dir, "failure") or f"Dispatch exited {rc}"
        log(f"schedule {schedule_id} failed after {took}s: {reason} — sending last snapshot")

        env = base_env()
        env.update(extra_env)
        env["SCHEDULE_ID"] = schedule_id
        env["DISPATCH_STATE_DIR"] = state_dir
        env["DISPATCH_FALLBACK_ONLY"] = "true"
        env["DISPATCH_FALLBACK_REASON"] = reason
        env.pop("DISPATCH_DEFER_FAILURE_RECORD", None)
        rc2, timed_out2 = run_runbook(env, FALLBACK_TIMEOUT_SEC)
        if rc2 == 0 or os.path.isfile(os.path.join(state_dir, "sent")):
            log(f"schedule {schedule_id} sent from last snapshot")
            delivered = True
        else:
            log(f"schedule {schedule_id} fallback send FAILED (exit {rc2}{', timeout' if timed_out2 else ''})")
        return delivered
    finally:
        shutil.rmtree(state_dir, ignore_errors=True)


def worker():
    while True:
        try:
            if not QUEUE_READY:
                prepare_queue()
                time.sleep(2)
                continue
            claimed = claim_next_job()
        except Exception as exc:
            log(f"Could not claim the next schedule: {exc}")
            time.sleep(3)
            continue
        if not claimed:
            time.sleep(2)
            continue
        job_id, schedule_id, extra_env = claimed
        with STATE_LOCK:
            CURRENT["schedule_id"] = schedule_id
            CURRENT["started_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        ok = False
        try:
            with RUN_LOCK:
                ok = bool(dispatch_scheduled(schedule_id, extra_env))
        except Exception as exc:  # keep the queue alive for the next schedule
            log(f"schedule {schedule_id} crashed: {exc}")
        finally:
            try:
                finish_job(job_id, "done" if ok else "failed", "" if ok else "send did not complete")
            except Exception as exc:
                log(f"Could not record schedule {schedule_id} result: {exc}")
            with STATE_LOCK:
                CURRENT["schedule_id"] = None
                CURRENT["started_at"] = None


def on_sigterm(signum, frame):
    with STATE_LOCK:
        running = CURRENT["schedule_id"]
    try:
        pending = queued_ids()
    except Exception:
        pending = []
    log(f"SIGTERM: running={running} queued_not_started={pending}")
    raise SystemExit(0)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.route()

    def do_POST(self):
        self.route()

    def respond(self, code, body, content_type="text/plain; charset=utf-8"):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def route(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)

        def q(*names):
            for name in names:
                value = (query.get(name) or [None])[0]
                if value:
                    return value
            return None

        if parsed.path.rstrip("/") == "/status":
            try:
                pending = queued_ids()
            except Exception:
                pending = []
            with STATE_LOCK:
                payload = {"running": dict(CURRENT), "queued": pending}
            self.respond(200, json.dumps(payload), "application/json")
            return

        schedule_id = q("schedule_id", "scheduleId") or os.environ.get("SCHEDULE_ID")
        test_recipient = q("test_recipient", "testRecipient") or os.environ.get("TEST_RECIPIENT")
        full_ingest = q("full_ingest", "fullIngest") or os.environ.get("FULL_INGEST")

        extra_env = {}
        if full_ingest and str(full_ingest).lower() in ("1", "true", "yes"):
            extra_env["FULL_INGEST"] = "true"

        if test_recipient or RUNBOOK != DISPATCH_RUNBOOK:
            self.run_sync(schedule_id, str(test_recipient or "").strip(), extra_env)
            return

        if not schedule_id:
            self.respond(400, "schedule_id is required\n")
            return

        try:
            added, position = enqueue(str(schedule_id), extra_env)
        except Exception as exc:
            log(f"schedule {schedule_id} could not be queued: {exc}")
            self.respond(503, "schedule could not be queued\n")
            return
        log(f"schedule {schedule_id} {'queued' if added else 'already queued'} (position {position})")
        self.respond(
            202,
            json.dumps({"schedule_id": schedule_id, "queued": added, "position": position}),
            "application/json",
        )

    def run_sync(self, schedule_id, test_recipient, extra_env):
        """Test sends (Admin UI waits for 'delivered') and non-dispatch runbooks; serialized with the queue."""
        try:
            env = base_env()
            env.update(extra_env)
            if schedule_id:
                env["SCHEDULE_ID"] = str(schedule_id)
            if test_recipient:
                env["TEST_RECIPIENT"] = test_recipient
                log(f"test send {schedule_id} to {test_recipient}")
            with RUN_LOCK:
                rc, timed_out = run_runbook(env, SYNC_TIMEOUT_SEC)
            if timed_out:
                self.respond(504, "Runbook execution timed out.")
                return
            if rc != 0:
                self.respond(500, f"Runbook exited {rc}\n")
                return
            if REPORT_FILE_PATH and os.path.isfile(REPORT_FILE_PATH):
                with open(REPORT_FILE_PATH, "rb") as f:
                    self.respond(200, f.read(), "text/html; charset=utf-8")
            else:
                self.respond(200, "OK\n")
        except Exception as e:
            self.respond(500, f"Unexpected error: {e}")

    def log_message(self, format, *args):
        print(f"{self.address_string()} - {format % args}", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, on_sigterm)
    start_cloud_sql_proxy()
    prepare_queue()
    threading.Thread(target=proxy_watchdog, name="proxy-watchdog", daemon=True).start()
    threading.Thread(target=worker, name="schedule-queue", daemon=True).start()
    log(f"Starting HTTP server on port {PORT}; scheduled sends are queued and run ops/runbooks/{RUNBOOK} one at a time")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    server.serve_forever()
