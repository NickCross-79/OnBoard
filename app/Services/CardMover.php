<?php

namespace App\Services;

use App\Models\Card;
use App\Models\Column;
use Illuminate\Support\Facades\DB;

class CardMover
{
    /**
     * Move a card to a position inside a target column and re-index every
     * affected column to contiguous integer positions (0..n) — no floats.
     *
     * @return array{card: Card, from: Column, to: Column, columns: array<int, array<int, int>>}
     *                array "columns" maps column id => ordered card ids after the move.
     */
    public function move(Card $card, Column $target, int $position): array
    {
        return DB::transaction(function () use ($card, $target, $position) {
            $source = $card->column;

            $sourceIds = $source->cards()->whereKeyNot($card->id)->pluck('id')->all();

            $targetIds = $source->is($target)
                ? $sourceIds
                : $target->cards()->pluck('id')->all();

            $position = max(0, min($position, count($targetIds)));
            array_splice($targetIds, $position, 0, [$card->id]);

            $card->forceFill(['column_id' => $target->id])->save();

            $affected = [$target->id => $targetIds];
            if (! $source->is($target)) {
                $affected[$source->id] = $sourceIds;
            }

            foreach ($affected as $columnId => $ids) {
                $this->reindex($columnId, $ids);
            }

            return [
                'card' => $card->refresh(),
                'from' => $source,
                'to' => $target,
                'columns' => $affected,
            ];
        });
    }

    /**
     * Persist positions 0..n for the given ordered card ids in one statement.
     */
    private function reindex(int $columnId, array $orderedIds): void
    {
        if ($orderedIds === []) {
            return;
        }

        $cases = [];
        $bindings = [];
        foreach ($orderedIds as $index => $id) {
            $cases[] = 'WHEN ? THEN CAST(? AS INTEGER)';
            $bindings[] = $id;
            $bindings[] = $index;
        }

        $bindings[] = $columnId;

        DB::update(
            'UPDATE cards SET position = CASE id '.implode(' ', $cases).' END WHERE column_id = ?',
            $bindings
        );
    }
}
