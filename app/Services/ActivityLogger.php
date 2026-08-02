<?php

namespace App\Services;

use App\Events\ActivityLogged;
use App\Models\Board;
use App\Models\Card;
use App\Models\CardActivity;
use App\Models\User;

class ActivityLogger
{
    /**
     * Persist a board activity entry and broadcast it to the board channel.
     * Broadcast goes to everyone (not toOthers) so the actor's own feed
     * updates live after drag-and-drop actions that skip a page reload.
     */
    public function log(Board $board, User $user, string $action, ?Card $card = null, array $meta = []): CardActivity
    {
        $activity = CardActivity::create([
            'board_id' => $board->id,
            'card_id' => $card?->id,
            'user_id' => $user->id,
            'action' => $action,
            'meta' => $meta,
        ]);

        broadcast(new ActivityLogged($board, $activity));

        return $activity;
    }
}
