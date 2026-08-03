<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>{{ config('app.name', 'OnBoard') }} — Real-time collaborative kanban boards</title>
        <meta name="description" content="Organize work into boards, columns, and cards — and watch every teammate's screen update the moment anything changes. Free to use, nothing to install.">
        @vite(['resources/css/app.css'])
    </head>
    <body class="bg-white font-sans text-gray-800 antialiased">

        {{-- Nav --}}
        <header class="sticky top-0 z-20 border-b border-gray-100 bg-white/90 backdrop-blur">
            <nav class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
                <a href="/"><x-application-logo /></a>
                <div class="flex items-center gap-3">
                    <a href="{{ route('login') }}" class="px-3 py-2 text-sm font-semibold text-gray-600 hover:text-gray-900">Log in</a>
                    <a href="{{ route('register') }}"
                       class="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-600">
                        Get started
                    </a>
                </div>
            </nav>
        </header>

        {{-- Hero --}}
        <section class="relative overflow-hidden">
            <div aria-hidden="true" class="pointer-events-none absolute -top-32 right-0 h-96 w-96 rounded-full bg-sky-100 blur-3xl"></div>
            <div aria-hidden="true" class="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-amber-50 blur-3xl"></div>

            <div class="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:py-24">
                <div>
                    <h1 class="text-4xl font-extrabold tracking-tight text-gray-900 sm:text-5xl">
                        Kanban boards your whole team sees
                        <span class="text-sky-500">move</span>
                        <span class="text-amber-500">in</span>
                        <span class="text-emerald-500">real&nbsp;time</span>.
                    </h1>
                    <p class="mt-5 max-w-xl text-lg text-gray-600">
                        OnBoard turns your team's work into boards, columns, and cards.
                        Drag a card and it moves on every teammate's screen instantly —
                        no refreshing, no "who has the latest version?", no waiting.
                    </p>
                    <div class="mt-8 flex flex-wrap items-center gap-4">
                        <a href="{{ route('register') }}"
                           class="rounded-lg bg-gray-900 px-6 py-3 text-sm font-semibold text-white shadow hover:bg-gray-700">
                            Get started — it's free
                        </a>
                        <a href="{{ route('login') }}"
                           class="rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                            Log in
                        </a>
                    </div>
                    <p class="mt-5 text-sm text-gray-400">
                        Free to use &middot; No credit card &middot; Nothing to install
                    </p>
                </div>

                {{-- Mock kanban board (pure CSS) --}}
                <div aria-hidden="true" class="select-none">
                    <div class="rounded-2xl border border-gray-200 bg-gray-50 p-4 shadow-xl">
                        {{-- fake board header --}}
                        <div class="mb-4 flex items-center justify-between px-1">
                            <div class="h-3 w-28 rounded bg-gray-300"></div>
                            <div class="flex -space-x-2">
                                <span class="relative inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-500 text-[10px] font-bold text-white ring-2 ring-gray-50">AN
                                    <span class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-gray-50 motion-safe:animate-pulse"></span>
                                </span>
                                <span class="relative inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white ring-2 ring-gray-50">BO
                                    <span class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-gray-50 motion-safe:animate-pulse"></span>
                                </span>
                                <span class="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white ring-2 ring-gray-50">CS</span>
                            </div>
                        </div>

                        <div class="grid grid-cols-3 gap-3">
                            {{-- To Do --}}
                            <div class="rounded-lg bg-gray-200/70 p-2">
                                <div class="mb-2 h-1.5 w-12 rounded-full bg-sky-400"></div>
                                <div class="space-y-2">
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-4/5 rounded bg-gray-300"></div>
                                        <div class="mt-1.5 h-2 w-1/2 rounded bg-gray-200"></div>
                                    </div>
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-3/5 rounded bg-gray-300"></div>
                                        <div class="mt-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[8px] font-semibold text-amber-700">Due soon</div>
                                    </div>
                                </div>
                            </div>
                            {{-- Doing --}}
                            <div class="rounded-lg bg-gray-200/70 p-2">
                                <div class="mb-2 h-1.5 w-12 rounded-full bg-amber-400"></div>
                                <div class="space-y-2">
                                    {{-- the "live" card --}}
                                    <div class="rounded-md border border-sky-200 bg-white p-2 shadow-md motion-safe:animate-card-drift">
                                        <div class="flex items-start justify-between gap-1">
                                            <div class="h-2 w-3/5 rounded bg-gray-300"></div>
                                            <span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-500 text-[7px] font-bold text-white">AN</span>
                                        </div>
                                        <div class="mt-1.5 h-2 w-4/5 rounded bg-gray-200"></div>
                                    </div>
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-2/3 rounded bg-gray-300"></div>
                                    </div>
                                </div>
                            </div>
                            {{-- Done --}}
                            <div class="rounded-lg bg-gray-200/70 p-2">
                                <div class="mb-2 h-1.5 w-12 rounded-full bg-emerald-400"></div>
                                <div class="space-y-2">
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-3/4 rounded bg-gray-300"></div>
                                        <div class="mt-1.5 flex items-center gap-1">
                                            <span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[7px] font-bold text-white">CS</span>
                                            <div class="h-2 w-1/3 rounded bg-gray-200"></div>
                                        </div>
                                    </div>
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-1/2 rounded bg-gray-300"></div>
                                    </div>
                                    <div class="rounded-md bg-white p-2 shadow-sm">
                                        <div class="h-2 w-2/3 rounded bg-gray-300"></div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {{-- fake live feed line --}}
                        <div class="mt-4 flex items-center gap-2 rounded-lg bg-white px-3 py-2 shadow-sm">
                            <span class="h-2 w-2 shrink-0 rounded-full bg-emerald-500 motion-safe:animate-pulse"></span>
                            <p class="truncate text-[11px] text-gray-500">
                                <span class="font-semibold text-gray-700">Alice</span> moved
                                <span class="font-medium text-gray-700">"Ship the launch post"</span> to
                                <span class="font-medium text-amber-600">Doing</span> — just now
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </section>

        {{-- Features --}}
        <section class="border-t border-gray-100 bg-gray-50">
            <div class="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
                <h2 class="text-center text-3xl font-bold tracking-tight text-gray-900">
                    Everything a team board should do
                </h2>
                <p class="mx-auto mt-3 max-w-2xl text-center text-gray-600">
                    Built for teams who want to see the same board — literally the same board — at the same time.
                </p>

                <div class="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {{-- Real-time sync --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-sky-100 text-sky-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Real-time sync</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            Every card move, edit, and new column appears on your teammates' screens the moment it happens. Nobody works from a stale board.
                        </p>
                    </div>
                    {{-- Drag and drop --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Drag &amp; drop</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            Grab a card and drop it where it belongs. Reorder within a column or move across columns — the board updates instantly as you drag.
                        </p>
                    </div>
                    {{-- Presence --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Live presence</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            Green-dotted avatars in the board header show exactly who's looking at the board right now — and disappear the moment they leave.
                        </p>
                    </div>
                    {{-- Activity feed --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-sky-100 text-sky-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Live activity feed</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            A running history of who did what — "Alice moved <em>Fix login bug</em> to Done" — updating live in a side panel on every board.
                        </p>
                    </div>
                    {{-- Roles --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Roles &amp; permissions</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            Invite teammates by email as editors or viewers. Owners control membership; viewers can follow along without touching anything.
                        </p>
                    </div>
                    {{-- Due dates & assignees --}}
                    <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
                        <div class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" /></svg>
                        </div>
                        <h3 class="mt-4 font-semibold text-gray-900">Due dates &amp; assignees</h3>
                        <p class="mt-2 text-sm text-gray-600">
                            Give every card an owner and a deadline. Color-coded badges flag what's overdue, what's due soon, and what can wait.
                        </p>
                    </div>
                </div>
            </div>
        </section>

        {{-- How it works --}}
        <section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 class="text-center text-3xl font-bold tracking-tight text-gray-900">Up and running in a minute</h2>
            <div class="mt-12 grid gap-10 sm:grid-cols-3">
                <div class="text-center">
                    <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-500 text-lg font-bold text-white">1</div>
                    <h3 class="mt-4 font-semibold text-gray-900">Create a board</h3>
                    <p class="mt-2 text-sm text-gray-600">Name it, add columns for your workflow — To&nbsp;Do, Doing, Done, or anything else.</p>
                </div>
                <div class="text-center">
                    <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500 text-lg font-bold text-white">2</div>
                    <h3 class="mt-4 font-semibold text-gray-900">Invite your team</h3>
                    <p class="mt-2 text-sm text-gray-600">Add teammates by email and choose what they can do — edit the board or just follow along.</p>
                </div>
                <div class="text-center">
                    <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500 text-lg font-bold text-white">3</div>
                    <h3 class="mt-4 font-semibold text-gray-900">Work together, live</h3>
                    <p class="mt-2 text-sm text-gray-600">Everyone sees the same board at the same time. Drag a card and watch it move for the whole team.</p>
                </div>
            </div>
        </section>

        {{-- Self-hosting --}}
        <section class="border-t border-gray-100 bg-gray-50">
            <div class="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2">
                <div>
                    <span class="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
                        Open source
                    </span>
                    <h2 class="mt-4 text-3xl font-bold tracking-tight text-gray-900">
                        Or run it on your own servers
                    </h2>
                    <p class="mt-4 text-gray-600">
                        Some teams can't put their roadmap on someone else's infrastructure — so OnBoard
                        self-hosts completely. The websocket server ships with the app, which means no
                        third-party services, no API keys, and nothing about your boards ever leaving
                        your machines.
                    </p>
                    <ul class="mt-6 space-y-2 text-sm text-gray-600">
                        <li class="flex items-start gap-2">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clip-rule="evenodd" /></svg>
                            Every feature — real-time sync, presence, activity feed — works offline of any cloud
                        </li>
                        <li class="flex items-start gap-2">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clip-rule="evenodd" /></svg>
                            Runs on a single modest server — PHP, SQLite, no Redis or message broker
                        </li>
                        <li class="flex items-start gap-2">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clip-rule="evenodd" /></svg>
                            Sample nginx and systemd configs included, plus a step-by-step guide
                        </li>
                    </ul>
                    <div class="mt-8 flex flex-wrap gap-3">
                        <a href="https://github.com/NickCross-79/OnBoard" target="_blank" rel="noopener"
                           class="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-700">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="h-4 w-4"><path d="M12 .3a12 12 0 00-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2 0-.4-.5-1.6.2-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 016 0C17.3 4.7 18.3 5 18.3 5c.7 1.6.2 2.8.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1.1.9 2.3v3.3c0 .3.2.7.8.6A12 12 0 0012 .3" /></svg>
                            View on GitHub
                        </a>
                        <a href="https://github.com/NickCross-79/OnBoard/blob/main/docs/SELF_HOSTING.md" target="_blank" rel="noopener"
                           class="inline-flex items-center rounded-lg border border-gray-300 bg-white px-5 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                            Self-hosting guide
                        </a>
                    </div>
                </div>

                {{-- terminal mock --}}
                <div aria-hidden="true" class="overflow-hidden rounded-xl bg-gray-900 shadow-xl">
                    <div class="flex items-center gap-1.5 border-b border-gray-700/50 px-4 py-3">
                        <span class="h-2.5 w-2.5 rounded-full bg-red-400"></span>
                        <span class="h-2.5 w-2.5 rounded-full bg-amber-400"></span>
                        <span class="h-2.5 w-2.5 rounded-full bg-emerald-400"></span>
                    </div>
                    <pre class="overflow-x-auto px-4 py-4 text-[13px] leading-relaxed text-gray-300"><code><span class="text-emerald-400">$</span> git clone https://github.com/NickCross-79/OnBoard.git
<span class="text-emerald-400">$</span> composer install <span class="text-gray-500">&amp;&amp;</span> npm install <span class="text-gray-500">&amp;&amp;</span> npm run build
<span class="text-emerald-400">$</span> php artisan migrate

<span class="text-emerald-400">$</span> php artisan serve
<span class="text-sky-400">  INFO</span>  Server running on [http://localhost:8000]

<span class="text-emerald-400">$</span> php artisan reverb:start
<span class="text-sky-400">  INFO</span>  Starting server on 0.0.0.0:8080</code></pre>
                </div>
            </div>
        </section>

        {{-- CTA + demo --}}
        <section class="border-t border-gray-100 bg-gray-900">
            <div class="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6">
                <h2 class="text-3xl font-bold tracking-tight text-white">See it move for yourself</h2>
                <p class="mx-auto mt-3 max-w-xl text-gray-300">
                    The fastest way to get it: open OnBoard in two browser windows side by side,
                    drag a card in one, and watch it slide across the other.
                </p>
                <a href="{{ route('register') }}"
                   class="mt-8 inline-block rounded-lg bg-sky-500 px-8 py-3 text-sm font-semibold text-white shadow hover:bg-sky-400">
                    Create your free account
                </a>
                <p class="mt-6 text-xs text-gray-500">
                    Just exploring? Log in with a demo account: alice@example.com &middot; ben@example.com &middot;
                    carol@example.com &middot; devon@example.com — the password for each is <code class="rounded bg-gray-800 px-1.5 py-0.5 text-gray-300">password</code>
                </p>
            </div>
        </section>

        {{-- Footer --}}
        <footer class="border-t border-gray-100 bg-white">
            <div class="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 sm:flex-row sm:px-6">
                <x-application-logo />
                <p class="text-xs text-gray-400">
                    Real-time collaborative kanban boards &middot; &copy; {{ date('Y') }} OnBoard
                </p>
            </div>
        </footer>
    </body>
</html>
