import React from 'react';
import CalendarWidget from '../widgets/CalendarWidget.jsx';
import { useTitle } from '../hooks.js';

export default function CalendarPage() {
  useTitle('Calendar');
  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Calendar</h1>
          <p>Your private calendar. Only you can see these events.</p>
        </div>
      </div>
      <div style={{ maxWidth: 560 }}><CalendarWidget large /></div>
    </div>
  );
}
