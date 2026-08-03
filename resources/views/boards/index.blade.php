<x-app-layout>
    <x-slot name="header">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-semibold text-xl text-gray-800 leading-tight">
                    Welcome back, {{ Str::before(auth()->user()->name, ' ') }}
                </h2>
                <p class="mt-0.5 text-sm text-gray-500">Here's everything you're working on.</p>
            </div>
            <a href="{{ route('boards.create') }}"
               class="inline-flex items-center rounded-md bg-gray-800 px-4 py-2 text-xs font-semibold uppercase tracking-widest text-white hover:bg-gray-700">
                {{ __('New Board') }}
            </a>
        </div>
    </x-slot>

    <div class="py-12">
        <div class="max-w-7xl mx-auto sm:px-6 lg:px-8 px-4">
            @if (session('status'))
                <div class="mb-4 rounded-md bg-green-50 p-4 text-sm text-green-700">{{ session('status') }}</div>
            @endif

            @if ($boards->isEmpty())
                <div class="rounded-lg border-2 border-dashed border-gray-300 bg-white p-12 text-center">
                    <h3 class="text-lg font-medium text-gray-900">No boards yet</h3>
                    <p class="mt-1 text-sm text-gray-500">Create your first board to start organizing work with your team.</p>
                    <a href="{{ route('boards.create') }}"
                       class="mt-6 inline-flex items-center rounded-md bg-gray-800 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-700">
                        Create a board
                    </a>
                </div>
            @else
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    @foreach ($boards as $board)
                        @php
                            $accent = ['bg-sky-400', 'bg-amber-400', 'bg-emerald-400'][$loop->index % 3];
                        @endphp
                        <a href="{{ route('boards.show', $board) }}"
                           class="block overflow-hidden rounded-lg bg-white shadow transition hover:shadow-md">
                            <div class="h-1.5 {{ $accent }}"></div>
                            <div class="p-6">
                                <div class="flex items-start justify-between gap-2">
                                    <h3 class="text-lg font-semibold text-gray-900">{{ $board->name }}</h3>
                                    <span class="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                                        {{ ucfirst($board->pivot->role) }}
                                    </span>
                                </div>
                                @if ($board->description)
                                    <p class="mt-2 text-sm text-gray-600 line-clamp-2">{{ $board->description }}</p>
                                @endif

                                <div class="mt-5 flex items-center justify-between">
                                    <div class="flex -space-x-2">
                                        @foreach ($board->members->take(4) as $member)
                                            <x-avatar :user="$member" size="sm" />
                                        @endforeach
                                        @if ($board->members->count() > 4)
                                            <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-gray-200 text-[10px] font-semibold text-gray-600 ring-2 ring-white">
                                                +{{ $board->members->count() - 4 }}
                                            </span>
                                        @endif
                                    </div>
                                    <p class="text-xs text-gray-400">
                                        {{ $board->columns_count }} {{ Str::plural('column', $board->columns_count) }}
                                        · {{ $board->cards_count }} {{ Str::plural('card', $board->cards_count) }}
                                    </p>
                                </div>
                                <p class="mt-2 text-xs text-gray-400">Owned by {{ $board->owner->name }}</p>
                            </div>
                        </a>
                    @endforeach

                    <a href="{{ route('boards.create') }}"
                       class="flex min-h-[10rem] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 bg-white/50 p-6 text-gray-400 transition hover:border-sky-400 hover:text-sky-500">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-8 w-8">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                        <span class="text-sm font-semibold">Create new board</span>
                    </a>
                </div>
            @endif
        </div>
    </div>
</x-app-layout>
