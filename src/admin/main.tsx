import React from 'react';
import { createRoot } from 'react-dom/client';
import './admin.css';
import App from './App';

const container = document.getElementById('admin-root');
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
