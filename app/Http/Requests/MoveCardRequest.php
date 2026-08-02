<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class MoveCardRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()->can('manageCards', $this->route('card')->column->board);
    }

    public function rules(): array
    {
        return [
            'column_id' => ['required', 'integer', 'exists:columns,id'],
            'position' => ['required', 'integer', 'min:0'],
        ];
    }
}
