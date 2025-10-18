import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import axios from 'axios';

dotenv.config();
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: ["http://localhost:3000", "http://localhost:5000", "http://localhost:8080"],
    methods: ["GET", "POST"],
    credentials: true
  }
});

app.use(cors({
  origin: ["http://localhost:3000", "http://localhost:5000", "http://localhost:8080"],
  credentials: true
}));
app.use(express.json());

const INSTAGRAM_APP_ID = process.env.APP_ID || process.env.INSTAGRAM_APP_ID || process.env.FACEBOOK_APP_ID;
const PAGE_ID = process.env.PAGE_ID;
const INSTAGRAM_BUSINESS_ACCOUNT_ID = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID || '';
const INSTAGRAM_APP_SECRET = process.env.APP_SECRET || process.env.INSTAGRAM_APP_SECRET || process.env.FACEBOOK_APP_SECRET;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'my_verify_token_12345';
const PORT = process.env.PORT || 5000;
const REDIRECT_URI = process.env.REDIRECT_URI || `http://localhost:${PORT}/auth/instagram/callback`;

const users = new Map();
const conversations = new Map();

function getConversationKey(user1, user2) {
  return [user1, user2].sort().join('_');
}

function getUsersList() {
  return Array.from(users.values()).map(user => ({
    username: user.username,
    socketId: user.socketId,
    instagramId: user.instagramId,
    profilePicture: user.profilePicture
  }));
}

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  socket.on('join', (userData) => {
    const { username, instagramId, profilePicture } = userData;
    
    users.set(socket.id, { 
      username, 
      socketId: socket.id,
      instagramId: instagramId || null,
      profilePicture: profilePicture || null
    });
    
    io.emit('users_list', getUsersList());
    io.emit('user_joined', {
      username,
      userCount: users.size
    });
    
    console.log(`${username} joined the chat`);
  });

  socket.on('get_conversation', (data) => {
    const { user1, user2 } = data;
    const conversationKey = getConversationKey(user1, user2);
    const messages = conversations.get(conversationKey) || [];
    
    socket.emit('conversation_history', {
      otherUser: user2,
      messages
    });
  });

  socket.on('send_private_message', (data) => {
    const { from, to, text } = data;
    
    const message = {
      id: Date.now(),
      from,
      to,
      text,
      timestamp: new Date().toISOString()
    };
    
    const conversationKey = getConversationKey(from, to);
    if (!conversations.has(conversationKey)) {
      conversations.set(conversationKey, []);
    }
    conversations.get(conversationKey).push(message);
    
    const recipientSocket = Array.from(users.entries())
      .find(([_, user]) => user.username === to)?.[0];
    
    if (recipientSocket) {
      io.to(recipientSocket).emit('receive_private_message', message);
    }
    
    socket.emit('message_sent', message);
    console.log(`Private message from ${from} to ${to}: ${text}`);
  });

  socket.on('send_instagram_message', async (data) => {
    const { recipientId, message, from } = data;
    
    try {
      console.log(`Sending Instagram message to ${recipientId}:`, message);
      
      const url = `https://graph.facebook.com/v24.0/${PAGE_ID}/messages`;
      const params = { access_token: PAGE_ACCESS_TOKEN };
      const body = {
        recipient: { id: recipientId },
        message: { text: message }
      };
      
      const response = await axios.post(url, body, { params });
      
      const sentMessage = {
        id: response.data.message_id,
        text: message,
        from: 'self',
        to: recipientId,
        timestamp: new Date().toISOString(),
        platform: 'instagram'
      };
      
      socket.emit('instagram_message_sent', sentMessage);
      console.log('Instagram message sent via WebSocket!', response.data);
    } catch (error) {
      console.error('Instagram WebSocket send error:', error.response?.data || error.message);
      socket.emit('instagram_message_error', {
        error: 'Failed to send Instagram message',
        details: error.response?.data || error.message
      });
    }
  });

  socket.on('typing_dm', (data) => {
    const { from, to } = data;
    const recipientSocket = Array.from(users.entries())
      .find(([_, user]) => user.username === to)?.[0];
    
    if (recipientSocket) {
      io.to(recipientSocket).emit('user_typing_dm', { from, to });
    }
  });

  socket.on('stop_typing_dm', (data) => {
    const { from, to } = data;
    const recipientSocket = Array.from(users.entries())
      .find(([_, user]) => user.username === to)?.[0];
    
    if (recipientSocket) {
      io.to(recipientSocket).emit('user_stop_typing_dm', { from });
    }
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    users.delete(socket.id);
    
    if (user) {
      io.emit('users_list', getUsersList());
      io.emit('user_left', {
        username: user.username,
        userCount: users.size
      });
      console.log(`${user.username} left the chat`);
    }
  });
});

app.get('/auth/instagram', (req, res) => {
  if (!INSTAGRAM_APP_ID) {
    return res.status(500).json({ error: 'INSTAGRAM_APP_ID not configured in .env' });
  }
  
  const authUrl = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${INSTAGRAM_APP_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=instagram_basic&response_type=code`;
  
  console.log('Instagram OAuth URL generated:', authUrl);
  res.json({ authUrl });
});

app.get('/auth/instagram/callback', async (req, res) => {
  const { code } = req.query;

  try {
    const tokenUrl = 'https://graph.facebook.com/v21.0/oauth/access_token';
    const tokenParams = {
      client_id: INSTAGRAM_APP_ID,
      client_secret: INSTAGRAM_APP_SECRET,
      redirect_uri: REDIRECT_URI,
      code: code
    };
    
    const tokenResponse = await axios.get(tokenUrl, { params: tokenParams });
    const access_token = tokenResponse.data.access_token;

    const profileUrl = `https://graph.facebook.com/v21.0/me`;
    const profileParams = {
      access_token: access_token,
      fields: 'id,name,email'
    };
    
    const userProfile = await axios.get(profileUrl, { params: profileParams });

    const userData = encodeURIComponent(JSON.stringify({
      id: userProfile.data.id,
      username: userProfile.data.name,
      email: userProfile.data.email,
      access_token: access_token,
    }));

    const clientUrl = process.env.CLIENT_URL || 'http://localhost:3000';
    res.redirect(`${clientUrl}/auth/callback?user=${userData}`);
  } catch (error) {
    console.error('Instagram OAuth error:', error.response?.data || error.message);
    const clientUrl = process.env.CLIENT_URL || 'http://localhost:3000';
    res.redirect(`${clientUrl}?error=auth_failed`);
  }
});

app.get('/api/instagram/profile/:userId', async (req, res) => {
  const { userId } = req.params;
  const access_token = req.query.access_token;

  try {
    const url = `https://graph.facebook.com/v21.0/me`;
    const params = {
      access_token: access_token,
      fields: 'id,name,email,picture'
    };
    
    const response = await axios.get(url, { params });
    res.json(response.data);
  } catch (error) {
    console.error('Error fetching Instagram profile:', error.response?.data || error.message);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

async function getInstagramAccountId() {
  if (INSTAGRAM_BUSINESS_ACCOUNT_ID) {
    console.log('Using provided Instagram Business Account ID:', INSTAGRAM_BUSINESS_ACCOUNT_ID);
    return INSTAGRAM_BUSINESS_ACCOUNT_ID;
  }
  
  if (PAGE_ACCESS_TOKEN) {
    try {
      console.log('Auto-discovering Instagram account from token...');
      
      const url = `https://graph.facebook.com/v24.0/me/accounts`;
      const params = {
        access_token: PAGE_ACCESS_TOKEN,
        fields: 'id,name,instagram_business_account'
      };
      
      const pagesResponse = await axios.get(url, { params });
      
      const pageWithInstagram = pagesResponse.data.data?.find(
        page => page.instagram_business_account
      );
      
      if (pageWithInstagram) {
        const igAccountId = pageWithInstagram.instagram_business_account.id;
        console.log('Auto-discovered Instagram Account:', igAccountId);
        console.log('Connected to Facebook Page:', pageWithInstagram.name);
        return igAccountId;
      }
      
      if (PAGE_ID) {
        const pageUrl = `https://graph.facebook.com/v24.0/${PAGE_ID}`;
        const pageParams = {
          access_token: PAGE_ACCESS_TOKEN,
          fields: 'instagram_business_account'
        };
        
        const response = await axios.get(pageUrl, { params: pageParams });
        
        if (response.data.instagram_business_account) {
          console.log('Instagram Account from PAGE_ID:', response.data.instagram_business_account.id);
          return response.data.instagram_business_account.id;
        }
      }
      
      console.error('No Instagram Business Account found');
      return null;
    } catch (error) {
      console.error('Error auto-discovering Instagram account:', error.response?.data || error.message);
      return null;
    }
  }
  
  console.error('No PAGE_ACCESS_TOKEN provided');
  return null;
}

app.get('/api/instagram/discover', async (req, res) => {
  if (!PAGE_ACCESS_TOKEN) {
    return res.status(400).json({ error: 'PAGE_ACCESS_TOKEN not configured' });
  }

  try {
    console.log('Running full Instagram discovery...');
    
    const url = `https://graph.facebook.com/v24.0/me/accounts`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'id,name,instagram_business_account{id,username,name,profile_picture_url}'
    };
    
    const pagesResponse = await axios.get(url, { params });
    
    const pages = pagesResponse.data.data || [];
    const instagramAccounts = pages
      .filter(page => page.instagram_business_account)
      .map(page => ({
        pageName: page.name,
        pageId: page.id,
        instagramAccount: page.instagram_business_account
      }));

    res.json({
      success: true,
      totalPages: pages.length,
      pagesWithInstagram: instagramAccounts.length,
      accounts: instagramAccounts,
      recommendation: instagramAccounts.length > 0 
        ? `Use Instagram Account ID: ${instagramAccounts[0].instagramAccount.id}`
        : 'No Instagram Business Account found. Connect your Facebook Page to Instagram.'
    });
  } catch (error) {
    console.error('Discovery Error:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Failed to discover accounts',
      details: error.response?.data || error.message 
    });
  }
});

app.get('/api/instagram/account', async (req, res) => {
  if (!PAGE_ACCESS_TOKEN || !INSTAGRAM_BUSINESS_ACCOUNT_ID) {
    return res.status(400).json({ error: 'PAGE_ACCESS_TOKEN or INSTAGRAM_BUSINESS_ACCOUNT_ID not configured' });
  }

  try {
    console.log('Fetching Instagram profile for Account ID:', INSTAGRAM_BUSINESS_ACCOUNT_ID);
    
    const url = `https://graph.facebook.com/v24.0/${INSTAGRAM_BUSINESS_ACCOUNT_ID}`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'id,username,name,profile_picture_url,followers_count,follows_count'
    };
    
    const accountResponse = await axios.get(url, { params });

    res.json({
      success: true,
      account: accountResponse.data
    });
  } catch (error) {
    console.error('Instagram Account Error:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Failed to fetch Instagram account',
      details: error.response?.data || error.message 
    });
  }
});

app.get('/api/instagram/conversations', async (req, res) => {
  if (!PAGE_ACCESS_TOKEN || !PAGE_ID) {
    return res.status(400).json({ 
      error: 'PAGE_ACCESS_TOKEN or PAGE_ID not configured',
      hint: 'Add both PAGE_ACCESS_TOKEN and PAGE_ID to .env'
    });
  }

  try {
    console.log('Fetching Instagram conversations for Page ID:', PAGE_ID);

    const url = `https://graph.facebook.com/v24.0/${PAGE_ID}/conversations`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'participants,messages{message,from,created_time,id},updated_time',
      platform: 'instagram'
    };
    
    const response = await axios.get(url, { params });
    
    const contacts = [];
    const seen = new Set();
    
    if (response.data.data) {
      for (const conversation of response.data.data) {
        if (conversation.participants && conversation.participants.data) {
          for (const participant of conversation.participants.data) {
            if (!seen.has(participant.id)) {
              seen.add(participant.id);
              
              let profilePicture = null;
              try {
                const profileUrl = `https://graph.facebook.com/v24.0/${participant.id}`;
                const profileParams = {
                  access_token: PAGE_ACCESS_TOKEN,
                  fields: 'id,username,name,profile_picture_url'
                };
                const profileResponse = await axios.get(profileUrl, { params: profileParams });
                profilePicture = profileResponse.data.profile_picture_url;
              } catch (err) {
                console.log(`Could not fetch profile pic for ${participant.id}`);
              }
              
              contacts.push({
                id: participant.id,
                username: participant.username || participant.name || participant.id,
                name: participant.name || participant.username,
                profilePicture: profilePicture,
                lastMessage: conversation.messages?.data?.[0]?.message || '',
                updatedTime: conversation.updated_time,
                conversationId: conversation.id,
                demoMessages: [
                  {
                    id: 'demo_msg_1',
                    text: 'Hello! This is a demo message for the interview.',
                    from: participant.id,
                    timestamp: new Date(Date.now() - 3600000).toISOString()
                  },
                  {
                    id: 'demo_msg_2', 
                    text: 'Thanks for building this Instagram chat integration!',
                    from: 'self',
                    timestamp: new Date(Date.now() - 1800000).toISOString()
                  }
                ]
              });
            }
          }
        }
      }
    }
    
    if (contacts.length === 0) {
      console.log('Adding demo contacts for interview...');
      contacts.push(
        {
          id: 'demo_user_1',
          username: 'john_doe',
          name: 'John Doe',
          profilePicture: 'https://via.placeholder.com/150/007bff/ffffff?text=JD',
          lastMessage: 'Hey! How are you doing?',
          updatedTime: new Date().toISOString(),
          isDemo: true
        },
        {
          id: 'demo_user_2', 
          username: 'sarah_smith',
          name: 'Sarah Smith',
          profilePicture: 'https://via.placeholder.com/150/28a745/ffffff?text=SS',
          lastMessage: 'Thanks for the quick response!',
          updatedTime: new Date(Date.now() - 3600000).toISOString(),
          isDemo: true
        },
        {
          id: 'demo_user_3',
          username: 'mike_wilson', 
          name: 'Mike Wilson',
          profilePicture: 'https://via.placeholder.com/150/dc3545/ffffff?text=MW',
          lastMessage: 'Can we schedule a meeting?',
          updatedTime: new Date(Date.now() - 7200000).toISOString(),
          isDemo: true
        }
      );
    }
    
    res.json({
      success: true,
      conversations: response.data.data || [],
      contacts: contacts,
      count: contacts.length
    });
  } catch (error) {
    console.error('Instagram API Error:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Failed to fetch conversations',
      details: error.response?.data || error.message 
    });
  }
});

app.get('/api/instagram/conversation/:conversationId/messages', async (req, res) => {
  const { conversationId } = req.params;
  
  if (!PAGE_ACCESS_TOKEN) {
    return res.status(400).json({ 
      error: 'PAGE_ACCESS_TOKEN not configured in .env' 
    });
  }

  try {
    console.log(`Fetching messages for conversation ${conversationId}...`);
    
    const url = `https://graph.facebook.com/v21.0/${conversationId}/messages`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'message,from,created_time,id'
    };
    
    const response = await axios.get(url, { params });
    console.log('Conversation messages response:', response.data);
    
    res.json({
      success: true,
      messages: response.data.data || [],
      count: response.data.data?.length || 0
    });
  } catch (error) {
    console.error('Instagram Messages Error:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Failed to fetch conversation messages',
      details: error.response?.data || error.message 
    });
  }
});

app.post('/api/instagram/send', async (req, res) => {
  const { recipientId, message } = req.body;
  
  if (!PAGE_ACCESS_TOKEN || !PAGE_ID) {
    return res.status(400).json({ 
      error: 'PAGE_ACCESS_TOKEN or PAGE_ID not configured in .env' 
    });
  }

  try {
    const url = `https://graph.facebook.com/v24.0/${PAGE_ID}/messages`;
    const params = { access_token: PAGE_ACCESS_TOKEN };
    const body = {
      recipient: { id: recipientId },
      message: { text: message }
    };
    
    console.log(`Sending Instagram message via Page ${PAGE_ID} to ${recipientId}:`, message);
    
    const response = await axios.post(url, body, { params });
    
    console.log('Message sent successfully!', response.data);
    
    res.json({
      success: true,
      messageId: response.data.message_id,
      recipientId: response.data.recipient_id
    });
  } catch (error) {
    console.error('Send Message Error:', error.response?.data || error.message);
    
    const errorDetails = error.response?.data || error.message;
    
    if (errorDetails?.error?.code === 10) {
      res.status(400).json({ 
        success: false,
        error: 'Instagram messaging window limitation',
        message: 'You can only send messages to users who messaged you in the last 24 hours',
        details: errorDetails,
        suggestion: 'For demo purposes, have someone message your Instagram account first'
      });
    } else {
      res.status(500).json({ 
        success: false,
        error: 'Failed to send message',
        details: errorDetails 
      });
    }
  }
});

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  
  console.log('Webhook verification request:', { mode, token, expected: VERIFY_TOKEN });
  
  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('Webhook verified successfully!');
    res.status(200).send(challenge);
  } else {
    console.log('Webhook verification failed');
    res.sendStatus(403);
  }
});

app.post('/webhook', (req, res) => {
  const body = req.body;
  
  console.log('Webhook received:', JSON.stringify(body, null, 2));
  
  if (body.object === 'instagram') {
    body.entry?.forEach(async (entry) => {
      const messaging = entry.messaging?.[0];
      if (messaging) {
        const senderId = messaging.sender?.id;
        const recipientId = messaging.recipient?.id;
        const message = messaging.message;
        
        if (message?.text && senderId !== recipientId) {
          console.log(`Instagram DM from ${senderId}:`, message.text);
          
          try {
            const senderUrl = `https://graph.facebook.com/v24.0/${senderId}`;
            const senderParams = {
              access_token: PAGE_ACCESS_TOKEN,
              fields: 'id,username,name,profile_pic'
            };
            
            const senderResponse = await axios.get(senderUrl, { params: senderParams }).catch(() => null);
            const senderInfo = senderResponse?.data || { id: senderId, username: 'unknown' };
            
            const formattedMessage = {
              id: message.mid || Date.now().toString(),
              text: message.text,
              from: {
                id: senderId,
                username: senderInfo.username || 'unknown'
              },
              timestamp: new Date().toISOString(),
              platform: 'instagram'
            };
            
            console.log('Broadcasting Instagram message to all connected clients:', formattedMessage);
            
            io.emit('instagram_message_received', formattedMessage);
            
          } catch (error) {
            console.error('Error processing Instagram webhook:', error.response?.data || error.message);
          }
        }
      }
    });
    
    res.status(200).send('EVENT_RECEIVED');
  } else {
    res.sendStatus(404);
  }
});

app.get('/api/instagram/test', async (req, res) => {
  if (!PAGE_ACCESS_TOKEN) {
    return res.json({
      configured: false,
      message: 'PAGE_ACCESS_TOKEN not found in .env'
    });
  }

  try {
    const url = `https://graph.facebook.com/v24.0/me/accounts`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'id,name,instagram_business_account{id,username}'
    };
    
    const response = await axios.get(url, { params });
    
    const igAccount = response.data.data?.find(p => p.instagram_business_account)?.instagram_business_account;
    
    res.json({
      configured: true,
      token: 'Valid ✓',
      pages: response.data.data?.length || 0,
      instagramAccount: igAccount || null,
      message: igAccount ? `Connected to @${igAccount.username}` : 'No Instagram account found'
    });
  } catch (error) {
    res.json({
      configured: true,
      token: 'Invalid ✗',
      error: error.response?.data || error.message
    });
  }
});

app.get('/', (req, res) => {
  res.send('Chat Server is running ✅');
});

httpServer.listen(PORT, '127.0.0.1', async () => {
  console.log('\nServer running successfully!');
  console.log(`URL: http://localhost:${PORT}`);
  console.log('\nAvailable Endpoints:');
  console.log(`- GET  http://localhost:${PORT}/api/instagram/discover`);
  console.log(`- GET  http://localhost:${PORT}/api/instagram/test`);
  console.log(`- GET  http://localhost:${PORT}/api/instagram/account`);
  console.log(`- GET  http://localhost:${PORT}/api/instagram/conversations`);
  console.log(`- POST http://localhost:${PORT}/api/instagram/send`);
  console.log(`- GET  http://localhost:${PORT}/auth/instagram`);
  console.log(`- GET  http://localhost:${PORT}/webhook`);
  console.log(`- POST http://localhost:${PORT}/webhook`);
  
  if (PAGE_ACCESS_TOKEN && !INSTAGRAM_BUSINESS_ACCOUNT_ID) {
    console.log('Auto-discovering Instagram Business Account...\n');
    const discoveredId = await getInstagramAccountId();
    if (discoveredId) {
      console.log('Ready to handle Instagram messages!\n');
    } else {
      console.log('No Instagram account found. Check /api/instagram/discover\n');
    }
  }
});