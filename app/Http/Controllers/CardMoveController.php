<?php

namespace App\Http\Controllers;

use App\Events\CardMoved;
use App\Http\Requests\MoveCardRequest;
use App\Models\Card;
use App\Models\Column;
use App\Services\ActivityLogger;
use App\Services\CardMover;
use Illuminate\Http\JsonResponse;

class CardMoveController extends Controller
{
    public function __invoke(MoveCardRequest $request, Card $card, CardMover $mover, ActivityLogger $activity): JsonResponse
    {
        $board = $card->column->board;

        $target = Column::findOrFail($request->validated('column_id'));

        abort_unless($target->board_id === $board->id, 422, 'Target column belongs to a different board.');

        $result = $mover->move($card, $target, $request->validated('position'));

        broadcast(new CardMoved($board, $result['card'], $result['columns']))->toOthers();

        $activity->log($board, $request->user(), 'card.moved', $result['card'], [
            'card' => $result['card']->title,
            'from' => $result['from']->name,
            'to' => $result['to']->name,
        ]);

        return response()->json([
            'card' => [
                'id' => $result['card']->id,
                'column_id' => $result['card']->column_id,
                'position' => $result['card']->position,
            ],
            'columns' => collect($result['columns'])
                ->map(fn ($ids, $columnId) => ['id' => $columnId, 'card_ids' => $ids])
                ->values(),
        ]);
    }
}
