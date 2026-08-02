<x-app-layout>
    <x-slot name="header">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3">
                <h2 class="font-semibold text-xl text-gray-800 leading-tight">
                    {{ $board->name }}
                </h2>
                <span class="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    {{ ucfirst($role) }}
                </span>
            </div>

            <div class="flex items-center gap-4">
                {{-- Active viewers (populated via presence channel) --}}
                <div class="flex -space-x-2" data-presence-avatars></div>

                <div class="flex -space-x-2" title="Board members">
                    @foreach ($board->members->take(5) as $member)
                        <x-avatar :user="$member" size="md" />
                    @endforeach
                    @if ($board->members->count() > 5)
                        <span class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-600 ring-2 ring-white">
                            +{{ $board->members->count() - 5 }}
                        </span>
                    @endif
                </div>

                @can('update', $board)
                    <a href="{{ route('boards.edit', $board) }}" class="text-sm text-gray-600 hover:text-gray-900">
                        Settings
                    </a>
                @endcan
            </div>
        </div>
    </x-slot>

    <div class="py-6" data-board data-board-id="{{ $board->id }}" data-can-edit="{{ $canEdit ? '1' : '0' }}">
        <div class="mx-auto max-w-full px-4 sm:px-6 lg:px-8">
            @if (session('status'))
                <div class="mb-4 rounded-md bg-green-50 p-4 text-sm text-green-700">{{ session('status') }}</div>
            @endif
            @if ($errors->any())
                <div class="mb-4 rounded-md bg-red-50 p-4 text-sm text-red-700">
                    <ul class="list-disc pl-4">
                        @foreach ($errors->all() as $error)
                            <li>{{ $error }}</li>
                        @endforeach
                    </ul>
                </div>
            @endif

            <div class="flex items-start gap-4 overflow-x-auto pb-4" data-columns>
                @foreach ($board->columns as $column)
                    @include('boards.partials.column', ['column' => $column, 'board' => $board, 'canEdit' => $canEdit])
                @endforeach

                @if ($canEdit)
                    <div class="w-72 shrink-0" data-add-column>
                        <details class="rounded-lg bg-gray-200/40 p-3">
                            <summary class="cursor-pointer list-none text-sm font-medium text-gray-500 hover:text-gray-700">+ Add column</summary>
                            <form method="POST" action="{{ route('columns.store', $board) }}" class="mt-2 space-y-2">
                                @csrf
                                <input type="text" name="name" placeholder="Column name" required maxlength="60"
                                       class="block w-full rounded-md border-gray-300 text-sm shadow-sm" />
                                <button class="rounded-md bg-gray-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-700">Add column</button>
                            </form>
                        </details>
                    </div>
                @elseif ($board->columns->isEmpty())
                    <div class="w-full rounded-lg border-2 border-dashed border-gray-300 bg-white p-12 text-center text-sm text-gray-500">
                        This board has no columns yet.
                    </div>
                @endif
            </div>
        </div>
    </div>
</x-app-layout>
