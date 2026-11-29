import type { Config } from 'tailwindcss';
import defaultTheme from 'tailwindcss/defaultTheme';

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    // 布局常量（SIDEBAR_OFFSET_CLASS 等）以字面量类名存放在 lib，必须纳入扫描
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      screens: {
        'mobile-landscape': {
          raw: '(orientation: landscape) and (max-height: 700px)',
        },
      },
      fontFamily: {
        /* 爱奇艺官网字体栈：HarmonyOS Sans → PingFang → Microsoft YaHei */
        primary: [
          'HarmonyOS Sans SC',
          'PingFang SC',
          'Microsoft YaHei',
          'ui-sans-serif',
          'system-ui',
          ...defaultTheme.fontFamily.sans,
        ],
        display: [
          'HarmonyOS Sans SC',
          'PingFang SC',
          'Microsoft YaHei',
          'ui-sans-serif',
          'system-ui',
          ...defaultTheme.fontFamily.sans,
        ],
      },
      colors: {
        primary: {
          50: '#e3f7ff',
          100: '#b3ebff',
          200: '#a0dfff',
          300: '#5dd0ff',
          400: '#1ac1ff',
          500: '#00a8e6',
          600: '#0082b3',
          700: '#006b92',
          800: '#004d6b',
          900: '#123042',
        },
        /* 爱奇艺官方色板（提取自 iqiyi.com 线上 CSS 的高频实测值） */
        green: {
          50: '#e6f9ef',
          100: '#c3f2d8',
          200: '#8fe7b8',
          300: '#57e07a',
          400: '#00d157',
          500: '#00b84d',
          600: '#009940',
          700: '#00823a',
          800: '#005026',
          900: '#172e25',
        },
        emerald: {
          50: '#e6f9ef',
          100: '#c3f2d8',
          200: '#8fe7b8',
          300: '#57e07a',
          400: '#00d157',
          500: '#00b84d',
          600: '#009940',
          700: '#00823a',
          800: '#005026',
          900: '#172e25',
        },
        blue: {
          50: '#e3f7ff',
          100: '#b3ebff',
          200: '#a0dfff',
          300: '#5dd0ff',
          400: '#1ac1ff',
          500: '#00a8e6',
          600: '#0082b3',
          700: '#006b92',
          800: '#004d6b',
          900: '#123042',
        },
        gray: {
          50: '#f5f7fc',
          100: '#eef0f4',
          200: '#e0e3e8',
          300: '#c6cad2',
          400: '#9aa0ab',
          500: '#696969',
          600: '#52555c',
          700: '#292c33',
          800: '#232426',
          900: '#1c1d1f',
          950: '#111214',
        },
        dark: '#222222',
      },
      keyframes: {
        flicker: {
          '0%, 19.999%, 22%, 62.999%, 64%, 64.999%, 70%, 100%': {
            opacity: '0.99',
            filter:
              'drop-shadow(0 0 1px rgba(252, 211, 77)) drop-shadow(0 0 15px rgba(245, 158, 11)) drop-shadow(0 0 1px rgba(252, 211, 77))',
          },
          '20%, 21.999%, 63%, 63.999%, 65%, 69.999%': {
            opacity: '0.4',
            filter: 'none',
          },
        },
        shimmer: {
          '0%': {
            backgroundPosition: '-700px 0',
          },
          '100%': {
            backgroundPosition: '700px 0',
          },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        slideDown: {
          '0%': { transform: 'translateY(-10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        slideInFromRight: {
          '0%': { transform: 'translateX(100%)', opacity: '0' },
          '100%': { transform: 'translateX(0)', opacity: '1' },
        },
        kenBurns: {
          '0%': { transform: 'scale(1)' },
          '100%': { transform: 'scale(1.1)' },
        },
        wave: {
          '0%': { transform: 'rotate(0deg)' },
          '10%': { transform: 'rotate(14deg)' },
          '20%': { transform: 'rotate(-8deg)' },
          '30%': { transform: 'rotate(14deg)' },
          '40%': { transform: 'rotate(-4deg)' },
          '50%': { transform: 'rotate(10deg)' },
          '60%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(0deg)' },
        },
        slideInFromLeft: {
          '0%': { transform: 'translateX(-20px)', opacity: '0' },
          '100%': { transform: 'translateX(0)', opacity: '1' },
        },
      },
      animation: {
        flicker: 'flicker 3s linear infinite',
        shimmer: 'shimmer 1.3s linear infinite',
        'fade-in': 'fadeIn 0.3s ease-in-out',
        'slide-up': 'slideUp 0.3s ease-in-out',
        'slide-down': 'slideDown 0.3s ease-in-out',
        'slide-in-from-right': 'slideInFromRight 0.3s ease-out',
        'slide-in-from-left': 'slideInFromLeft 0.3s ease-out',
        'ken-burns': 'kenBurns 20s ease-out infinite alternate',
        wave: 'wave 2s ease-in-out infinite',
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'gradient-conic':
          'conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
} satisfies Config;

export default config;
