import WebSocket from 'ws';

const ws = new WebSocket('ws://localhost:7890');

ws.on('open', () => {
  console.log('Connected - rejoining session');

  // Join the same session
  ws.send(JSON.stringify({
    type: 'join',
    sessionId: 'test-history',
    clientId: 'test-client-2'
  }));

  // Close after a bit
  setTimeout(() => {
    ws.close();
    console.log('Closed');
    process.exit(0);
  }, 2000);
});

ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  console.log('Received:', msg.type);

  if (msg.type === 'session_history') {
    console.log('\n[History messages]:', msg.messages.length);
    msg.messages.forEach((m, i) => {
      console.log(`  ${i + 1}. [${m.role}]: ${m.content.substring(0, 50)}...`);
    });
  } else if (msg.type === 'error') {
    console.log('\n[Error]:', msg.message);
    process.exit(1);
  }
});

ws.on('error', (err) => {
  console.error('Error:', err);
  process.exit(1);
});
