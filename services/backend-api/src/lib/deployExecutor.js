'use strict';

const { GoogleAuth } = require('google-auth-library');

const GITHUB_REPO = process.env.DEPLOY_GITHUB_REPO || 'Refexdeveloper/notification_project';
const GCP_PROJECT = process.env.GCP_PROJECT || 'master-diorama-489103-u2';

function githubHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'refex-notification-engine',
  };
  const token = String(process.env.GITHUB_TOKEN || process.env.DEPLOY_GITHUB_TOKEN || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function githubJson(path) {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}${path}`, {
    headers: githubHeaders(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.message || `GitHub HTTP ${res.status}`);
    err.code = 'GITHUB_LOOKUP_FAILED';
    throw err;
  }
  return body;
}

async function resolveMainCommit(requestedSha) {
  const wanted = String(requestedSha || '').trim();
  const commit = await githubJson(`/commits/${encodeURIComponent(wanted || 'main')}`);
  const full = String(commit.sha || '').toLowerCase();
  if (!full) {
    const err = new Error('GitHub did not return a commit SHA');
    err.code = 'GITHUB_LOOKUP_FAILED';
    throw err;
  }
  const compare = await githubJson(`/compare/main...${encodeURIComponent(full)}`);
  const status = String(compare.status || '');
  if (status !== 'identical' && status !== 'behind') {
    const err = new Error('Deploy commit must already be on main');
    err.code = 'COMMIT_NOT_ON_MAIN';
    throw err;
  }
  const files = Array.isArray(commit.files)
    ? commit.files.map((file) => file.filename).filter(Boolean).slice(0, 40)
    : [];
  return {
    full_sha: full,
    short_sha: full.slice(0, 7),
    message: String(commit.commit?.message || '').split('\n')[0],
    files,
  };
}

async function authedClient() {
  const auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  return auth.getClient();
}

async function startApprovedDeploy({ target, commitSha }) {
  const resolved = await resolveMainCommit(commitSha);
  const client = await authedClient();
  const url = `https://cloudbuild.googleapis.com/v1/projects/${encodeURIComponent(GCP_PROJECT)}/builds`;
  const create = await client.request({
    url,
    method: 'POST',
    data: {
      timeout: '1800s',
      substitutions: {
        _TARGET: target,
        _FULL_SHA: resolved.full_sha,
        _SHORT_SHA: resolved.short_sha,
      },
      steps: [
        {
          name: 'gcr.io/cloud-builders/git',
          entrypoint: 'bash',
          args: [
            '-ceu',
            [
              `git clone "https://github.com/${GITHUB_REPO}.git" /workspace/src`,
              'git -C /workspace/src checkout --detach "${_FULL_SHA}"',
            ].join('\n'),
          ],
        },
        {
          name: 'ubuntu',
          dir: '/workspace/src',
          entrypoint: 'bash',
          args: [
            '-ceu',
            [
              'TARGET="${_TARGET}"',
              'need_backend=0; need_admin=0; need_runner=0',
              'case "$TARGET" in',
              '  backend-api) need_backend=1 ;;',
              '  admin-ui) need_admin=1 ;;',
              '  schedule-runner) need_runner=1 ;;',
              '  backend-and-admin) need_backend=1; need_admin=1 ;;',
              '  all) need_backend=1; need_admin=1; need_runner=1 ;;',
              '  *) echo "Unknown target $TARGET"; exit 1 ;;',
              'esac',
              'printf "%s" "$need_backend" > /workspace/need_backend',
              'printf "%s" "$need_admin" > /workspace/need_admin',
              'printf "%s" "$need_runner" > /workspace/need_runner',
            ].join('\n'),
          ],
        },
        {
          name: 'gcr.io/cloud-builders/docker',
          dir: '/workspace/src',
          entrypoint: 'sh',
          args: [
            '-ceu',
            'if [ "$(cat /workspace/need_backend)" = "1" ]; then docker build -t asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/backend-api:${_SHORT_SHA} -f services/backend-api/Dockerfile . && docker push asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/backend-api:${_SHORT_SHA}; fi',
          ],
        },
        {
          name: 'gcr.io/cloud-builders/docker',
          dir: '/workspace/src',
          entrypoint: 'sh',
          args: [
            '-ceu',
            'if [ "$(cat /workspace/need_admin)" = "1" ]; then docker build --no-cache -t asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/admin-ui:${_SHORT_SHA} --build-arg VITE_API_BASE_URL=/api/v1 --build-arg VITE_USE_BACKEND_API=true --build-arg BACKEND_UPSTREAM=https://refex-backend-api-dhwffeu7pq-el.a.run.app --build-arg BACKEND_HOST=refex-backend-api-dhwffeu7pq-el.a.run.app --build-arg CACHEBUST=${_SHORT_SHA} -f apps/admin-ui/Dockerfile apps/admin-ui && docker push asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/admin-ui:${_SHORT_SHA}; fi',
          ],
        },
        {
          name: 'gcr.io/cloud-builders/docker',
          dir: '/workspace/src',
          entrypoint: 'sh',
          args: [
            '-ceu',
            'if [ "$(cat /workspace/need_runner)" = "1" ]; then docker build -t asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/schedule-runner:${_SHORT_SHA} -f services/engagement-pipeline/Dockerfile.schedule-runner . && docker push asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report/schedule-runner:${_SHORT_SHA}; fi',
          ],
        },
        {
          name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
          dir: '/workspace/src',
          entrypoint: 'bash',
          args: [
            '-ceu',
            [
              'TARGET="${_TARGET}"',
              'SHA="${_SHORT_SHA}"',
              'PROJECT="$PROJECT_ID"',
              'REGION="asia-south1"',
              'REPO="asia-south1-docker.pkg.dev/$PROJECT_ID/refex-engagement-report"',
              'SQL="$PROJECT_ID:asia-south1:aasik-refex-engagement-report-live-it-service-request-a00-pg"',
              'SA="645830234926-compute@developer.gserviceaccount.com"',
              'if [[ "$TARGET" == "backend-api" || "$TARGET" == "backend-and-admin" || "$TARGET" == "all" ]]; then',
              '  gcloud run deploy refex-backend-api --project="$PROJECT" --region="$REGION" --image="$REPO/backend-api:$SHA" --platform=managed --port=8080 --allow-unauthenticated --service-account="$SA" --memory=512Mi --cpu=1 --timeout=1800 --min-instances=0 --max-instances=3 --add-cloudsql-instances="$SQL,$PROJECT_ID:asia-south1:p2p-mysql" --update-secrets="COMMENT_MAIL_API_KEY=comment-mail-api-key:latest" --update-env-vars="FORCE_CLOUDSQL_CONNECTOR=true,PG_STATEMENT_TIMEOUT_MS=300000"',
              '  gcloud run services update-traffic refex-backend-api --project="$PROJECT" --region="$REGION" --to-latest --quiet',
              'fi',
              'if [[ "$TARGET" == "admin-ui" || "$TARGET" == "backend-and-admin" || "$TARGET" == "all" ]]; then',
              '  gcloud run deploy refex-admin-ui --project="$PROJECT" --region="$REGION" --image="$REPO/admin-ui:$SHA" --platform=managed --port=8080 --allow-unauthenticated --service-account="$SA" --memory=256Mi --cpu=1 --min-instances=0 --max-instances=3',
              '  gcloud run services update-traffic refex-admin-ui --project="$PROJECT" --region="$REGION" --to-latest --quiet',
              'fi',
              'if [[ "$TARGET" == "schedule-runner" || "$TARGET" == "all" ]]; then',
              '  gcloud run deploy refex-schedule-runner --project="$PROJECT" --region="$REGION" --image="$REPO/schedule-runner:$SHA" --platform=managed --port=8080 --no-allow-unauthenticated --add-cloudsql-instances="$SQL" --memory=1Gi --cpu=1 --timeout=1800 --no-cpu-throttling --min-instances=1 --max-instances=1',
              '  gcloud run services update-traffic refex-schedule-runner --project="$PROJECT" --region="$REGION" --to-latest --quiet',
              'fi',
            ].join('\n'),
          ],
        },
      ],
      options: { logging: 'CLOUD_LOGGING_ONLY', machineType: 'E2_HIGHCPU_8' },
    },
  });
  const buildId = create.data?.metadata?.build?.id || create.data?.name || null;
  return { ...resolved, build_id: buildId, raw_name: create.data?.name || null };
}

async function readBuildStatus(buildId) {
  if (!buildId) return null;
  const client = await authedClient();
  const id = String(buildId).split('/').pop();
  const res = await client.request({
    url: `https://cloudbuild.googleapis.com/v1/projects/${encodeURIComponent(GCP_PROJECT)}/builds/${encodeURIComponent(id)}`,
    method: 'GET',
  });
  return {
    id: res.data?.id || id,
    status: res.data?.status || null,
    log_url: res.data?.logUrl || null,
  };
}

module.exports = {
  resolveMainCommit,
  startApprovedDeploy,
  readBuildStatus,
};
