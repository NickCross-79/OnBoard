<?php

namespace Tests\Feature;

use App\Models\Board;
use App\Models\Card;
use App\Models\Column;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CardMoveTest extends TestCase
{
    use RefreshDatabase;

    private Board $board;

    private Column $todo;

    private Column $doing;

    private User $editor;

    private User $viewer;

    protected function setUp(): void
    {
        parent::setUp();

        $owner = User::factory()->create();
        $this->editor = User::factory()->create();
        $this->viewer = User::factory()->create();

        $this->board = Board::factory()->for($owner, 'owner')->create();
        $this->board->members()->attach($owner, ['role' => Board::ROLE_OWNER]);
        $this->board->members()->attach($this->editor, ['role' => Board::ROLE_EDITOR]);
        $this->board->members()->attach($this->viewer, ['role' => Board::ROLE_VIEWER]);

        $this->todo = Column::factory()->for($this->board)->create(['name' => 'To Do', 'position' => 0]);
        $this->doing = Column::factory()->for($this->board)->create(['name' => 'Doing', 'position' => 1]);
    }

    private function seedCards(Column $column, int $count, string $prefix): array
    {
        return collect(range(0, $count - 1))
            ->map(fn (int $i) => Card::factory()->for($column)->create([
                'title' => "{$prefix} {$i}",
                'position' => $i,
            ]))
            ->all();
    }

    private function orderedTitles(Column $column): array
    {
        return $column->cards()->pluck('title')->all();
    }

    private function assertContiguousPositions(Column $column): void
    {
        $positions = $column->cards()->pluck('position')->all();
        $this->assertSame(range(0, count($positions) - 1), $positions);
    }

    public function test_reorder_within_a_column(): void
    {
        [$a, $b, $c] = $this->seedCards($this->todo, 3, 'Task');

        $this->actingAs($this->editor)
            ->patchJson("/cards/{$a->id}/move", ['column_id' => $this->todo->id, 'position' => 2])
            ->assertOk()
            ->assertJsonPath('card.position', 2);

        $this->assertSame(['Task 1', 'Task 2', 'Task 0'], $this->orderedTitles($this->todo));
        $this->assertContiguousPositions($this->todo);
    }

    public function test_move_across_columns_reindexes_both(): void
    {
        [$a, $b, $c] = $this->seedCards($this->todo, 3, 'Todo');
        [$x, $y] = $this->seedCards($this->doing, 2, 'Doing');

        $this->actingAs($this->editor)
            ->patchJson("/cards/{$b->id}/move", ['column_id' => $this->doing->id, 'position' => 1])
            ->assertOk()
            ->assertJsonPath('card.column_id', $this->doing->id);

        $this->assertSame(['Todo 0', 'Todo 2'], $this->orderedTitles($this->todo));
        $this->assertSame(['Doing 0', 'Todo 1', 'Doing 1'], $this->orderedTitles($this->doing));
        $this->assertContiguousPositions($this->todo);
        $this->assertContiguousPositions($this->doing);
    }

    public function test_position_is_clamped_to_column_bounds(): void
    {
        [$a] = $this->seedCards($this->todo, 1, 'Todo');
        $this->seedCards($this->doing, 2, 'Doing');

        $this->actingAs($this->editor)
            ->patchJson("/cards/{$a->id}/move", ['column_id' => $this->doing->id, 'position' => 99])
            ->assertOk()
            ->assertJsonPath('card.position', 2);

        $this->assertContiguousPositions($this->doing);
    }

    public function test_cannot_move_to_a_column_on_another_board(): void
    {
        [$a] = $this->seedCards($this->todo, 1, 'Todo');

        $foreignColumn = Column::factory()->create();

        $this->actingAs($this->editor)
            ->patchJson("/cards/{$a->id}/move", ['column_id' => $foreignColumn->id, 'position' => 0])
            ->assertStatus(422);

        $this->assertSame($this->todo->id, $a->fresh()->column_id);
    }

    public function test_viewer_cannot_move_cards(): void
    {
        [$a] = $this->seedCards($this->todo, 1, 'Todo');

        $this->actingAs($this->viewer)
            ->patchJson("/cards/{$a->id}/move", ['column_id' => $this->doing->id, 'position' => 0])
            ->assertForbidden();
    }

    public function test_stranger_cannot_move_cards(): void
    {
        [$a] = $this->seedCards($this->todo, 1, 'Todo');
        $stranger = User::factory()->create();

        $this->actingAs($stranger)
            ->patchJson("/cards/{$a->id}/move", ['column_id' => $this->doing->id, 'position' => 0])
            ->assertForbidden();
    }
}
