import defaultTheme from 'tailwindcss/defaultTheme';
import forms from '@tailwindcss/forms';

/** @type {import('tailwindcss').Config} */
export default {
    content: [
        './vendor/laravel/framework/src/Illuminate/Pagination/resources/views/*.blade.php',
        './storage/framework/views/*.php',
        './resources/views/**/*.blade.php',
    ],

    theme: {
        extend: {
            fontFamily: {
                sans: ['Figtree', ...defaultTheme.fontFamily.sans],
            },
            keyframes: {
                'card-drift': {
                    '0%, 100%': {
                        transform: 'translateY(0) rotate(0deg)',
                        boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                    },
                    '50%': {
                        transform: 'translateY(-6px) rotate(-1.5deg)',
                        boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.15)',
                    },
                },
            },
            animation: {
                'card-drift': 'card-drift 3.5s ease-in-out infinite',
            },
        },
    },

    plugins: [forms],
};
