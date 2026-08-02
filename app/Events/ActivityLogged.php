<?php

namespace App\Events;

use App\Models\Board;
use App\Models\CardActivity;

class ActivityLogged extends BoardEvent
{
    public function __construct(Board $board, public CardActivity $activity)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        $this->activity->load('user');

        return [
            'activity' => [
                'id' => $this->activity->id,
            ],
            'html' => view('boards.partials.activity', ['activity' => $this->activity])->render(),
        ];
    }
}
