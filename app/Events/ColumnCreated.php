<?php

namespace App\Events;

use App\Models\Board;
use App\Models\Column;

class ColumnCreated extends BoardEvent
{
    public function __construct(Board $board, public Column $column)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        $this->column->load('cards.assignee');

        return [
            'column' => [
                'id' => $this->column->id,
                'name' => $this->column->name,
            ],
            'html' => [
                'editable' => view('boards.partials.column', ['column' => $this->column, 'board' => $this->board, 'canEdit' => true])->render(),
                'readonly' => view('boards.partials.column', ['column' => $this->column, 'board' => $this->board, 'canEdit' => false])->render(),
            ],
        ];
    }
}
