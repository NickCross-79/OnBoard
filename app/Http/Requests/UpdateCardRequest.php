<?php

namespace App\Http\Requests;

use App\Models\User;
use Illuminate\Foundation\Http\FormRequest;

class UpdateCardRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()->can('manageCards', $this->route('card')->column->board);
    }

    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:160'],
            'description' => ['nullable', 'string', 'max:2000'],
            'due_date' => ['nullable', 'date'],
            'assignee_id' => ['nullable', 'integer', function (string $attribute, $value, \Closure $fail) {
                $assignee = User::find($value);
                if (! $assignee || ! $this->route('card')->column->board->isMember($assignee)) {
                    $fail('The assignee must be a member of this board.');
                }
            }],
        ];
    }
}
