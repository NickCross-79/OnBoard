<x-app-layout>
    <x-slot name="header">
        <div class="flex items-center justify-between">
            <h2 class="font-semibold text-xl text-gray-800 leading-tight">
                {{ __('Boards') }}
            </h2>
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
                        <a href="{{ route('boards.show', $board) }}"
                           class="block rounded-lg bg-white p-6 shadow transition hover:shadow-md">
                            <div class="flex items-start justify-between">
                                <h3 class="text-lg font-semibold text-gray-900">{{ $board->name }}</h3>
                                <span class="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                                    {{ ucfirst($board->pivot->role) }}
                                </span>
                            </div>
                            @if ($board->description)
                                <p class="mt-2 text-sm text-gray-600 line-clamp-2">{{ $board->description }}</p>
                            @endif
                            <p class="mt-4 text-xs text-gray-400">
                                {{ $board->columns_count }} {{ Str::plural('column', $board->columns_count) }}
                                · owned by {{ $board->owner->name }}
                            </p>
                        </a>
                    @endforeach
                </div>
            @endif
        </div>
    </div>
</x-app-layout>
