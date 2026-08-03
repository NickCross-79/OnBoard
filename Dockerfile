# syntax=docker/dockerfile:1

# --- Stage 1: build frontend assets ---
# Separate from the runtime image so Node never has to exist in production.
FROM node:20-alpine AS assets
WORKDIR /app

# Vite bakes these in at build time, so they must be present now, not just
# at container runtime. Render injects dashboard env vars as build ARGs
# automatically (see render.yaml): https://render.com/docs/docker-secrets
ARG VITE_BROADCASTER=reverb
ARG VITE_PUSHER_APP_KEY
ARG VITE_PUSHER_APP_CLUSTER
ENV VITE_BROADCASTER=$VITE_BROADCASTER \
    VITE_PUSHER_APP_KEY=$VITE_PUSHER_APP_KEY \
    VITE_PUSHER_APP_CLUSTER=$VITE_PUSHER_APP_CLUSTER

COPY package.json package-lock.json ./
RUN npm ci
COPY resources resources
COPY vite.config.js tailwind.config.js postcss.config.js ./
RUN npm run build

# --- Stage 2: runtime image ---
# richarvey/nginx-php-fpm is Render's documented base image for Laravel:
# https://render.com/docs/deploy-php-laravel-docker
FROM richarvey/nginx-php-fpm:3.1.6

COPY . .
COPY --from=assets /app/public/build public/build

# Image config
ENV SKIP_COMPOSER=1
ENV WEBROOT=/var/www/html/public
ENV PHP_ERRORS_STDERR=1
ENV RUN_SCRIPTS=1
ENV REAL_IP_HEADER=1
# Route every non-file request through index.php. Without this the base
# image's nginx uses `try_files $uri $uri/ =404`, so only `/` works and
# every other Laravel route (e.g. /register) hits nginx's own 404 page
# before ever reaching PHP.
ENV PHP_CATCHALL=1

# Laravel config
ENV APP_ENV=production
ENV APP_DEBUG=false
ENV LOG_CHANNEL=stderr

# Allow composer to run as root
ENV COMPOSER_ALLOW_SUPERUSER=1

CMD ["/start.sh"]
