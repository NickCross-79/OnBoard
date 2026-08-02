<?php

namespace App\Events;

use App\Models\Board;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

/**
 * Base class for realtime board updates. Everything broadcasts on the
 * board's private channel, authorized in routes/channels.php.
 */
abstract class BoardEvent implements ShouldBroadcast
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(public Board $board)
    {
    }

    public function broadcastOn(): array
    {
        return [new PrivateChannel('board.'.$this->board->id)];
    }
}
