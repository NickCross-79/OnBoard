<?php

namespace App\Http\Controllers;

use App\Models\Board;
use Illuminate\Http\JsonResponse;

class BoardStateController extends Controller
{
    /**
     * Current column/card ordering as JSON — used by the client to reconcile
     * after a failed optimistic move.
     */
    public function __invoke(Board $board): JsonResponse
    {
        $this->authorize('view', $board);

        return response()->json([
            'columns' => $board->columns()->with('cards:id,column_id,position')->get()
                ->map(fn ($column) => [
                    'id' => $column->id,
                    'card_ids' => $column->cards->pluck('id')->all(),
                ]),
        ]);
    }
}
