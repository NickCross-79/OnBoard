<li class="flex gap-3 py-3" data-activity-id="{{ $activity->id }}">
    <x-avatar :user="$activity->user" size="sm" class="mt-0.5" />
    <div class="min-w-0 text-xs">
        <p class="text-gray-700">
            <span class="font-semibold text-gray-900">{{ $activity->user->name }}</span>
            {{ $activity->description() }}
        </p>
        <p class="mt-0.5 text-gray-400" title="{{ $activity->created_at->toDayDateTimeString() }}">
            {{ $activity->created_at->diffForHumans() }}
        </p>
    </div>
</li>
