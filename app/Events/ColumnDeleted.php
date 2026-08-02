<?php

namespace App\Events;

use App\Models\Board;

class ColumnDeleted extends BoardEvent
{
    public function __construct(Board $board, public int $columnId)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        return [
            'column' => [
                'id' => $this->columnId,
            ],
        ];
    }
}
