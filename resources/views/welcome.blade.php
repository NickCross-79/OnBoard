<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>{{ config('app.name', 'OnBoard') }}</title>
        @vite(['resources/css/app.css'])
    </head>
    <body class="font-sans antialiased">
        <div class="flex min-h-screen flex-col items-center justify-center bg-gray-100 px-6">
            <x-application-logo />

            <h1 class="mt-6 max-w-xl text-center text-3xl font-bold tracking-tight text-gray-900">
                Real-time collaborative kanban boards
            </h1>
            <p class="mt-3 max-w-lg text-center text-sm text-gray-600">
                Organize work into boards, columns, and cards. Drag cards between columns and watch
                every teammate's screen update instantly — self-hosted, no third-party services.
            </p>

            <div class="mt-8 flex items-center gap-4">
                @if (Route::has('login'))
                    <a href="{{ route('login') }}"
                       class="rounded-md bg-gray-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-700">
                        Log in
                    </a>
                @endif
                @if (Route::has('register'))
                    <a href="{{ route('register') }}"
                       class="text-sm font-semibold text-gray-700 hover:text-gray-900">
                        Register &rarr;
                    </a>
                @endif
            </div>

            <p class="mt-10 text-xs text-gray-400">
                Demo accounts: alice@example.com · ben@example.com · carol@example.com · devon@example.com — password: <code>password</code>
            </p>
        </div>
    </body>
</html>
