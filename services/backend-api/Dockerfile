FROM node:20-bookworm-slim

WORKDIR /app

COPY services/backend-api/package.json ./
RUN npm install --omit=dev

COPY services/backend-api/src ./src
COPY db/seeds ./db/seeds
COPY db/migrations ./db/migrations

ENV NODE_ENV=production
ENV PORT=8080
ENV REPO_ROOT=/app
EXPOSE 8080

CMD ["node", "src/index.js"]
