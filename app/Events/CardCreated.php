<?php

namespace App\Events;

use App\Models\Board;
use App\Models\Card;

class CardCreated extends BoardEvent
{
    public function __construct(Board $board, public Card $card)
    {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        $this->card->load('assignee');

        return [
            'card' => [
                'id' => $this->card->id,
                'column_id' => $this->card->column_id,
            ],
            'html' => [
                'editable' => view('boards.partials.card', ['card' => $this->card, 'board' => $this->board, 'canEdit' => true])->render(),
                'readonly' => view('boards.partials.card', ['card' => $this->card, 'board' => $this->board, 'canEdit' => false])->render(),
            ],
        ];
    }
}
