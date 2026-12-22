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
                    DEFAULT: '#2C59A0', 
                },
                secondary: {
                    DEFAULT: '#64748B', 
                },
                themeLight: '#F1F5F9', 
                themeDark: '#111827',  
            }
        },
    },
    plugins: [],
}