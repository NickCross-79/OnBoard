#!/usr/bin/env bash
# Run automatically on container start by richarvey/nginx-php-fpm (RUN_SCRIPTS=1).
#
# Migrations run right after dependencies are installed, before anything
# else, and with `set -e` still active — if migrate fails, the script
# stops here loudly instead of the app silently booting with no schema.
# The cache commands after are best-effort: a caching hiccup shouldn't
# block the app from running with an already-migrated database.
set -e

echo "Running composer"
composer install --no-dev --working-dir=/var/www/html

echo "Running migrations..."
php artisan migrate --force

set +e

echo "Caching config..."
php artisan config:cache

echo "Caching routes..."
php artisan route:cache

echo "Caching views..."
php artisan view:cache
