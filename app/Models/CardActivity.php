<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CardActivity extends Model
{
    use HasFactory;

    protected $table = 'card_activity';

    protected $fillable = ['board_id', 'card_id', 'user_id', 'action', 'meta'];

    protected function casts(): array
    {
        return [
            'meta' => 'array',
        ];
    }

    public function board(): BelongsTo
    {
        return $this->belongsTo(Board::class);
    }

    public function card(): BelongsTo
    {
        return $this->belongsTo(Card::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * Human-readable sentence for the feed, e.g. "moved “Fix login” from To Do to Doing".
     */
    public function description(): string
    {
        $meta = $this->meta ?? [];
        $card = $meta['card'] ?? 'a card';

        return match ($this->action) {
            'card.created' => sprintf('added “%s” to %s', $card, $meta['column'] ?? 'a column'),
            'card.updated' => sprintf('updated “%s”', $card),
            'card.moved' => ($meta['from'] ?? null) === ($meta['to'] ?? null)
                ? sprintf('reordered “%s” in %s', $card, $meta['to'] ?? '?')
                : sprintf('moved “%s” from %s to %s', $card, $meta['from'] ?? '?', $meta['to'] ?? '?'),
            'card.deleted' => sprintf('deleted “%s”', $card),
            'column.created' => sprintf('added column %s', $meta['column'] ?? '?'),
            'column.updated' => sprintf('renamed a column to %s', $meta['column'] ?? '?'),
            'column.deleted' => sprintf('deleted column %s', $meta['column'] ?? '?'),
            'member.added' => sprintf('added %s as %s', $meta['member'] ?? 'someone', $meta['role'] ?? 'member'),
            'member.updated' => sprintf('changed %s’s role to %s', $meta['member'] ?? 'someone', $meta['role'] ?? '?'),
            'member.removed' => sprintf('removed %s from the board', $meta['member'] ?? 'someone'),
            default => $this->action,
        };
    }
}
