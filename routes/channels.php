<?php

use App\Models\Board;
use App\Models\User;
use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('App.Models.User.{id}', function (User $user, int $id) {
    return (int) $user->id === (int) $id;
});

/*
 * Private board channel: realtime card/column/activity events.
 * Only board members may subscribe.
 */
Broadcast::channel('board.{board}', function (User $user, Board $board) {
    return $board->isMember($user);
});

/*
 * Presence channel: "who is viewing this board right now".
 * Members join with the data needed to render their avatar.
 */
Broadcast::channel('board.{board}.presence', function (User $user, Board $board) {
    if (! $board->isMember($user)) {
        return false;
    }

    return [
        'id' => $user->id,
        'name' => $user->name,
        'initials' => $user->initials(),
        'color' => $user->avatarColor(),
    ];
});
