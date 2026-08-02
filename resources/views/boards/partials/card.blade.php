<li class="rounded-md bg-white p-3 shadow-sm {{ $canEdit ? 'cursor-grab' : '' }}" data-card data-card-id="{{ $card->id }}">
    <div class="flex items-start justify-between gap-2">
        <p class="text-sm font-medium text-gray-800" data-card-title>{{ $card->title }}</p>
        @if ($card->assignee)
            <x-avatar :user="$card->assignee" size="sm" data-card-assignee />
        @endif
    </div>

    @if ($card->description)
        <p class="mt-1 text-xs text-gray-500 line-clamp-2" data-card-description>{{ $card->description }}</p>
    @endif

    @if ($card->due_date)
        @php
            $dueClass = $card->due_date->isPast() && ! $card->due_date->isToday()
                ? 'bg-red-100 text-red-700'
                : ($card->due_date->diffInDays(now()->startOfDay(), true) <= 2
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-gray-100 text-gray-600');
        @endphp
        <span class="mt-2 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium {{ $dueClass }}" data-card-due>
            Due {{ $card->due_date->format('M j') }}
        </span>
    @endif

    @if ($canEdit)
        <details class="mt-2" data-no-drag>
            <summary class="cursor-pointer list-none text-[11px] text-gray-400 hover:text-gray-600">Edit</summary>
            <form method="POST" action="{{ route('cards.update', $card) }}" class="mt-2 space-y-2 border-t border-gray-100 pt-2">
                @csrf
                @method('PATCH')
                <input type="text" name="title" value="{{ $card->title }}" required maxlength="160"
                       class="block w-full rounded-md border-gray-300 text-sm shadow-sm" />
                <textarea name="description" rows="2" maxlength="2000" placeholder="Description"
                          class="block w-full rounded-md border-gray-300 text-sm shadow-sm">{{ $card->description }}</textarea>
                <div class="flex gap-2">
                    <input type="date" name="due_date" value="{{ $card->due_date?->format('Y-m-d') }}"
                           class="block w-full rounded-md border-gray-300 text-xs shadow-sm" />
                    <select name="assignee_id" class="block w-full rounded-md border-gray-300 text-xs shadow-sm">
                        <option value="">Unassigned</option>
                        @foreach ($board->members as $member)
                            <option value="{{ $member->id }}" @selected($card->assignee_id === $member->id)>{{ $member->name }}</option>
                        @endforeach
                    </select>
                </div>
                <button class="rounded-md bg-gray-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-700">Save</button>
            </form>
            <form method="POST" action="{{ route('cards.destroy', $card) }}" class="mt-2"
                  onsubmit="return confirm('Delete this card?')">
                @csrf
                @method('DELETE')
                <button class="text-[11px] font-medium text-red-600 hover:text-red-800">Delete card</button>
            </form>
        </details>
    @endif
</li>
