/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class', 
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                primary: {
                    DEFAULT: 'var(--cms-primary)', 
                },
                secondary: {
                    DEFAULT: '#5F6B67', 
                },
                themeLight: '#F7FAF9', 
                themeDark: '#0B1512',  
            }
        },
    },
    plugins: [],
}