<?php

namespace App\Events;

use App\Models\Board;

class CardDeleted extends BoardEvent
{
    public function __construct(Board $board, public int $cardId, public int $columnId)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        return [
            'card' => [
                'id' => $this->cardId,
                'column_id' => $this->columnId,
            ],
        ];
    }
}
