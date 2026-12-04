import React from 'react';
import { Link } from 'react-router-dom';
import { useTitle } from '../hooks.js';

export default function NotFound() {
  useTitle('Not found');
  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Page not found</h1>
          <p>That address does not match anything in the Hub.</p>
        </div>
      </div>
      <div><Link to="/" className="btn">Back to Home</Link></div>
    </div>
  );
}
