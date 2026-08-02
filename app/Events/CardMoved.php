<?php

namespace App\Events;

use App\Models\Board;
use App\Models\Card;

class CardMoved extends BoardEvent
{
    /**
     * @param  array<int, array<int, int>>  $columns  column id => ordered card ids
     */
    public function __construct(
        Board $board,
        public Card $card,
        public array $columns,
    ) {
        parent::__construct($board);
    }

    public function broadcastWith(): array
    {
        return [
            'card' => [
                'id' => $this->card->id,
                'column_id' => $this->card->column_id,
                'position' => $this->card->position,
            ],
            'columns' => collect($this->columns)
                ->map(fn ($ids, $columnId) => ['id' => $columnId, 'card_ids' => $ids])
                ->values()
                ->all(),
        ];
    }
}
