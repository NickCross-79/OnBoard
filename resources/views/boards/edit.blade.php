<x-app-layout>
    <x-slot name="header">
        <h2 class="font-semibold text-xl text-gray-800 leading-tight">
            {{ $board->name }} — {{ __('Settings') }}
        </h2>
    </x-slot>

    <div class="py-12">
        <div class="max-w-2xl mx-auto sm:px-6 lg:px-8 px-4 space-y-6">
            @if (session('status'))
                <div class="rounded-md bg-green-50 p-4 text-sm text-green-700">{{ session('status') }}</div>
            @endif

            <form method="POST" action="{{ route('boards.update', $board) }}" class="rounded-lg bg-white p-6 shadow space-y-6">
                @csrf
                @method('PATCH')
                <h3 class="text-lg font-medium text-gray-900">Board details</h3>

                <div>
                    <x-input-label for="name" :value="__('Name')" />
                    <x-text-input id="name" name="name" type="text" class="mt-1 block w-full"
                                  :value="old('name', $board->name)" required />
                    <x-input-error class="mt-2" :messages="$errors->get('name')" />
                </div>

                <div>
                    <x-input-label for="description" :value="__('Description')" />
                    <textarea id="description" name="description" rows="3"
                              class="mt-1 block w-full rounded-md border-gray-300 shadow-sm">{{ old('description', $board->description) }}</textarea>
                    <x-input-error class="mt-2" :messages="$errors->get('description')" />
                </div>

                <div class="flex items-center justify-end gap-3">
                    <a href="{{ route('boards.show', $board) }}" class="text-sm text-gray-600 hover:text-gray-900">Back to board</a>
                    <x-primary-button>{{ __('Save') }}</x-primary-button>
                </div>
            </form>

            @can('manageMembers', $board)
                <div class="rounded-lg bg-white p-6 shadow space-y-4">
                    <h3 class="text-lg font-medium text-gray-900">Members</h3>

                    <ul class="divide-y divide-gray-100">
                        @foreach ($board->members as $member)
                            <li class="flex items-center justify-between gap-3 py-3">
                                <div class="flex items-center gap-3">
                                    <x-avatar :user="$member" size="md" />
                                    <div>
                                        <p class="text-sm font-medium text-gray-800">{{ $member->name }}</p>
                                        <p class="text-xs text-gray-500">{{ $member->email }}</p>
                                    </div>
                                </div>

                                @if ($member->id === $board->user_id)
                                    <span class="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">Owner</span>
                                @else
                                    <div class="flex items-center gap-2">
                                        <form method="POST" action="{{ route('boards.members.update', [$board, $member]) }}" class="flex items-center gap-2">
                                            @csrf
                                            @method('PATCH')
                                            <select name="role" class="rounded-md border-gray-300 text-xs shadow-sm">
                                                <option value="editor" @selected($member->pivot->role === 'editor')>Editor</option>
                                                <option value="viewer" @selected($member->pivot->role === 'viewer')>Viewer</option>
                                            </select>
                                            <button class="text-xs font-medium text-gray-600 hover:text-gray-900">Update</button>
                                        </form>
                                        <form method="POST" action="{{ route('boards.members.destroy', [$board, $member]) }}"
                                              onsubmit="return confirm('Remove {{ $member->name }} from this board?')">
                                            @csrf
                                            @method('DELETE')
                                            <button class="text-xs font-medium text-red-600 hover:text-red-800">Remove</button>
                                        </form>
                                    </div>
                                @endif
                            </li>
                        @endforeach
                    </ul>

                    <form method="POST" action="{{ route('boards.members.store', $board) }}" class="flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
                        @csrf
                        <div class="grow">
                            <x-input-label for="email" value="Add member by email" />
                            <x-text-input id="email" name="email" type="email" class="mt-1 block w-full" placeholder="teammate@example.com" required />
                            <x-input-error class="mt-2" :messages="$errors->get('email')" />
                        </div>
                        <div>
                            <x-input-label for="role" value="Role" />
                            <select id="role" name="role" class="mt-1 rounded-md border-gray-300 shadow-sm">
                                <option value="editor">Editor</option>
                                <option value="viewer">Viewer</option>
                            </select>
                        </div>
                        <x-primary-button>{{ __('Add') }}</x-primary-button>
                    </form>
                </div>
            @endcan

            @can('delete', $board)
                <div class="rounded-lg bg-white p-6 shadow">
                    <h3 class="text-lg font-medium text-red-700">Danger zone</h3>
                    <p class="mt-1 text-sm text-gray-500">Deleting a board permanently removes its columns, cards, and activity.</p>
                    <form method="POST" action="{{ route('boards.destroy', $board) }}" class="mt-4"
                          onsubmit="return confirm('Delete this board permanently?')">
                        @csrf
                        @method('DELETE')
                        <x-danger-button>{{ __('Delete Board') }}</x-danger-button>
                    </form>
                </div>
            @endcan
        </div>
    </div>
</x-app-layout>
