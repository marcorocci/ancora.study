FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
WORKDIR /workspace

COPY docs/design/tokens.json ./docs/design/tokens.json
COPY landing/package.json landing/pnpm-lock.yaml ./landing/

WORKDIR /workspace/landing
RUN pnpm install --frozen-lockfile

COPY landing/ ./

ARG VITE_APP_URL="https://app.ancora.study"
ARG VITE_UMAMI_SCRIPT_URL=""
ARG VITE_UMAMI_WEBSITE_ID=""

ENV VITE_APP_URL=${VITE_APP_URL}
ENV VITE_UMAMI_SCRIPT_URL=${VITE_UMAMI_SCRIPT_URL}
ENV VITE_UMAMI_WEBSITE_ID=${VITE_UMAMI_WEBSITE_ID}

RUN pnpm run build && pnpm run check:bundle

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY landing/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/landing/dist /usr/share/nginx/html

EXPOSE 8080
