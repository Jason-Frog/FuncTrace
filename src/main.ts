import { createApp } from 'vue';
import App from './App.vue';
import './styles/main.css';

if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
  document.documentElement.classList.add('dark');
}

createApp(App).mount('#app');
