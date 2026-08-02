@props(['user', 'size' => 'md'])

@php
    $sizeClasses = [
        'xs' => 'h-5 w-5 text-[9px]',
        'sm' => 'h-6 w-6 text-[10px]',
        'md' => 'h-8 w-8 text-xs',
        'lg' => 'h-10 w-10 text-sm',
    ][$size];
@endphp

<span {{ $attributes->merge(['class' => "inline-flex {$sizeClasses} shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-white"]) }}
      style="background-color: {{ $user->avatarColor() }}"
      title="{{ $user->name }}">
    {{ $user->initials() }}
</span>
