#!/usr/bin/env python3
import json
import os
import queue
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

# Staging tables are shared, so only one runbook may run at a time on this instance.
RUN_LOCK = threading.Lock()
JOBS = queue.Queue()
STATE_LOCK = threading.Lock()
QUEUED_IDS = []
CURRENT = {"schedule_id": None, "started_at": None}


def log(msg):
    print(f"[schedule-runner] {msg}", flush=True)


def start_cloud_sql_proxy():
    if not CLOUD_SQL_CONNECTION_NAME:
        log("No CLOUD_SQL_CONNECTION_NAME set, skipping proxy startup")
        return
    log(f"Starting Cloud SQL Proxy for {CLOUD_SQL_CONNECTION_NAME} on 127.0.0.1:5432")
    subprocess.Popen(
        ["/usr/local/bin/cloud-sql-proxy", "--port", "5432", CLOUD_SQL_CONNECTION_NAME],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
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
    env.setdefault("REPO_ROOT", "/app")
    return env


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
            return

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
        if rc2 == 0:
            log(f"schedule {schedule_id} sent from last snapshot")
        else:
            log(f"schedule {schedule_id} fallback send FAILED (exit {rc2}{', timeout' if timed_out2 else ''})")
    finally:
        shutil.rmtree(state_dir, ignore_errors=True)


def worker():
    while True:
        schedule_id, extra_env = JOBS.get()
        with STATE_LOCK:
            if schedule_id in QUEUED_IDS:
                QUEUED_IDS.remove(schedule_id)
            CURRENT["schedule_id"] = schedule_id
            CURRENT["started_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        try:
            with RUN_LOCK:
                dispatch_scheduled(schedule_id, extra_env)
        except Exception as exc:  # keep the queue alive for the next schedule
            log(f"schedule {schedule_id} crashed: {exc}")
        finally:
            with STATE_LOCK:
                CURRENT["schedule_id"] = None
                CURRENT["started_at"] = None
            JOBS.task_done()


def enqueue(schedule_id, extra_env):
    with STATE_LOCK:
        if schedule_id in QUEUED_IDS:
            return False, QUEUED_IDS.index(schedule_id) + 1
        QUEUED_IDS.append(schedule_id)
        position = len(QUEUED_IDS)
    JOBS.put((schedule_id, extra_env))
    return True, position


def on_sigterm(signum, frame):
    with STATE_LOCK:
        pending = list(QUEUED_IDS)
        running = CURRENT["schedule_id"]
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
            with STATE_LOCK:
                payload = {"running": dict(CURRENT), "queued": list(QUEUED_IDS)}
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

        added, position = enqueue(str(schedule_id), extra_env)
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
    threading.Thread(target=worker, name="schedule-queue", daemon=True).start()
    log(f"Starting HTTP server on port {PORT}; scheduled sends are queued and run ops/runbooks/{RUNBOOK} one at a time")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    server.serve_forever()
