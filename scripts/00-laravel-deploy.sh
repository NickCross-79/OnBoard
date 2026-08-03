#!/usr/bin/env bash
# Run automatically on container start by richarvey/nginx-php-fpm (RUN_SCRIPTS=1).
set -e

echo "Running composer"
composer install --no-dev --working-dir=/var/www/html

echo "Caching config..."
php artisan config:cache

echo "Caching routes..."
php artisan route:cache

echo "Caching views..."
php artisan view:cache

echo "Running migrations..."
php artisan migrate --force
