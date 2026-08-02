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
                    <div class="w-72 shrink-0 rounded-lg bg-gray-200/70 p-3" data-column data-column-id="{{ $column->id }}">
                        <div class="mb-3 flex items-center justify-between px-1">
                            <h3 class="text-sm font-semibold text-gray-700" data-column-name>{{ $column->name }}</h3>
                            @if ($canEdit)
                                <details class="relative">
                                    <summary class="cursor-pointer list-none rounded px-1.5 text-gray-500 hover:bg-gray-300" aria-label="Column actions">⋯</summary>
                                    <div class="absolute right-0 z-10 mt-1 w-56 rounded-md border border-gray-200 bg-white p-3 shadow-lg">
                                        <form method="POST" action="{{ route('columns.update', $column) }}" class="space-y-2">
                                            @csrf
                                            @method('PATCH')
                                            <label class="block text-xs font-medium text-gray-600">Rename column</label>
                                            <input type="text" name="name" value="{{ $column->name }}" required maxlength="60"
                                                   class="block w-full rounded-md border-gray-300 text-sm shadow-sm" />
                                            <button class="rounded-md bg-gray-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-700">Save</button>
                                        </form>
                                        <form method="POST" action="{{ route('columns.destroy', $column) }}" class="mt-3 border-t border-gray-100 pt-3"
                                              onsubmit="return confirm('Delete this column and all of its cards?')">
                                            @csrf
                                            @method('DELETE')
                                            <button class="text-xs font-medium text-red-600 hover:text-red-800">Delete column</button>
                                        </form>
                                    </div>
                                </details>
                            @endif
                        </div>

                        <ul class="min-h-[2.5rem] space-y-2" data-cards data-column-id="{{ $column->id }}">
                            @forelse ($column->cards as $card)
                                @include('boards.partials.card', ['card' => $card, 'board' => $board, 'canEdit' => $canEdit])
                            @empty
                                <li class="rounded-md border-2 border-dashed border-gray-300 px-3 py-4 text-center text-xs text-gray-400" data-empty-hint>
                                    Drop cards here
                                </li>
                            @endforelse
                        </ul>

                        @if ($canEdit)
                            <details class="mt-2">
                                <summary class="cursor-pointer list-none rounded-md px-2 py-1.5 text-sm text-gray-500 hover:bg-gray-300">+ Add card</summary>
                                <form method="POST" action="{{ route('cards.store', $column) }}" class="mt-2 space-y-2 rounded-md bg-white p-3 shadow">
                                    @csrf
                                    <input type="text" name="title" placeholder="Card title" required maxlength="160"
                                           class="block w-full rounded-md border-gray-300 text-sm shadow-sm" />
                                    <textarea name="description" rows="2" placeholder="Description (optional)" maxlength="2000"
                                              class="block w-full rounded-md border-gray-300 text-sm shadow-sm"></textarea>
                                    <div class="flex gap-2">
                                        <input type="date" name="due_date" class="block w-full rounded-md border-gray-300 text-xs shadow-sm" />
                                        <select name="assignee_id" class="block w-full rounded-md border-gray-300 text-xs shadow-sm">
                                            <option value="">Unassigned</option>
                                            @foreach ($board->members as $member)
                                                <option value="{{ $member->id }}">{{ $member->name }}</option>
                                            @endforeach
                                        </select>
                                    </div>
                                    <button class="rounded-md bg-gray-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-700">Add card</button>
                                </form>
                            </details>
                        @endif
                    </div>
                @endforeach

                @if ($canEdit)
                    <div class="w-72 shrink-0">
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
