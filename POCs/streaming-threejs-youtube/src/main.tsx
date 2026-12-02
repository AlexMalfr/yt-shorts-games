import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import HeadlessRenderer from './HeadlessRenderer';
import './styles.css';

const renderer = new URLSearchParams(location.search).get('renderer') === '1';
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{renderer ? <HeadlessRenderer /> : <App />}</React.StrictMode>);
