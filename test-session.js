import WebSocket from 'ws';

const ws = new WebSocket('ws://localhost:7890');
let actualSessionId = null;

ws.on('open', () => {
  console.log('Connected');

  // Join session
  ws.send(JSON.stringify({
    type: 'join',
    sessionId: 'test-history',
    clientId: 'test-client-1'
  }));
});

ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  console.log('Received:', msg.type, msg.message || '');

  if (msg.type === 'joined') {
    actualSessionId = msg.sessionId;
    console.log('Got actual sessionId:', actualSessionId);

    // Wait a bit then send a message using the actual sessionId
    setTimeout(() => {
      ws.send(JSON.stringify({
        type: 'message',
        sessionId: actualSessionId,
        clientId: 'test-client-1',
        content: 'Hello, this is a test message'
      }));
    }, 500);
  } else if (msg.type === 'stream_delta') {
    process.stdout.write(msg.content);
  } else if (msg.type === 'stream_end') {
    console.log('\n[Stream ended]');
    // Close after stream ends
    setTimeout(() => {
      ws.close();
      console.log('Closed');
      process.exit(0);
    }, 500);
  } else if (msg.type === 'session_history') {
    console.log('\n[History messages]:', msg.messages.length);
  } else if (msg.type === 'error') {
    console.log('\n[Error]:', msg.message);
    process.exit(1);
  }
});

ws.on('error', (err) => {
  console.error('Error:', err);
  process.exit(1);
});
