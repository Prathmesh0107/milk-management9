import React from 'react';
// Retain cached records on chunk-load failure, e.g. when a new build is published mid-route.
export class Recovery extends React.Component<{ children: React.ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    if (!this.state.error) return this.props.children;
    const lang = localStorage.getItem('lang');
    return (
      <main role="alert" className="card m-4">
        <h1 className="font-bold">Milk Manager</h1>
        <p>
          {lang === 'mr'
            ? 'स्क्रीन उघडता आली नाही. पुन्हा जोडून नोंद तपासा.'
            : lang === 'hi'
              ? 'स्क्रीन नहीं खुली। फिर से जुड़ें और नोंद जाँचें।'
              : 'This screen could not load. Reconnect and check the last entry before retrying.'}
        </p>
        <button className="btn-primary mt-3" onClick={() => location.reload()}>
          {lang === 'mr' ? 'पुन्हा उघडा' : lang === 'hi' ? 'फिर खोलें' : 'Reload'}
        </button>
      </main>
    );
  }
}
