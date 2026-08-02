<?php

namespace App\Events;

use App\Models\Board;
use App\Models\Column;

class ColumnUpdated extends BoardEvent
{
    public function __construct(Board $board, public Column $column)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        return [
            'column' => [
                'id' => $this->column->id,
                'name' => $this->column->name,
            ],
        ];
    }
}
