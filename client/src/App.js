import { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';
import './App.css';

function App() {
  const [username, setUsername] = useState('');
  const [isJoined, setIsJoined] = useState(false);
  const [message, setMessage] = useState('');
  const [users, setUsers] = useState([]);
  const [instagramContacts, setInstagramContacts] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [conversations, setConversations] = useState({});
  const [typingUser, setTypingUser] = useState('');
  const [notification, setNotification] = useState('');
  const [instagramUser, setInstagramUser] = useState(null);
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const messagesEndRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const socketRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const showNotification = (text) => {
    setNotification(text);
    setTimeout(() => setNotification(''), 3000);
  };

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const userParam = urlParams.get('user');
    const error = urlParams.get('error');

    if (userParam) {
      try {
        const userData = JSON.parse(decodeURIComponent(userParam));
        setInstagramUser(userData);
        setUsername(userData.username);
        window.history.replaceState({}, document.title, '/');
      } catch (e) {
        console.error('Error parsing Instagram user data:', e);
      }
    }

    if (error) {
      showNotification('Instagram login failed. Please try again.');
      window.history.replaceState({}, document.title, '/');
    }

    socketRef.current = io('http://localhost:5000', {
      transports: ['websocket', 'polling']
    });

    const socket = socketRef.current;

    socket.on('connect', () => {
      console.log('Connected to server:', socket.id);
    });

    socket.on('users_list', (usersList) => {
      setUsers(usersList.filter(user => user.username !== username));
    });

    socket.on('user_joined', (data) => {
      if (data.username !== username) {
        showNotification(`${data.username} joined the chat`);
      }
    });

    socket.on('user_left', (data) => {
      showNotification(`${data.username} left the chat`);
    });

    socket.on('conversation_history', (data) => {
      setConversations(prev => ({
        ...prev,
        [data.otherUser]: data.messages
      }));
    });

    socket.on('receive_private_message', (message) => {
      const otherUser = message.from === username ? message.to : message.from;
      setConversations(prev => ({
        ...prev,
        [otherUser]: [...(prev[otherUser] || []), message]
      }));
    });

    socket.on('instagram_message_sent', (message) => {
      setConversations(prev => {
        const currentConv = prev[selectedUser] || [];
        const filtered = currentConv.filter(msg => !msg.sending);
        return {
          ...prev,
          [selectedUser]: [message, ...filtered]
        };
      });
      
      showNotification('Message sent to Instagram! ✓');
    });

    socket.on('instagram_message_error', (error) => {
      console.error('Instagram message error:', error);
      showNotification('Failed to send Instagram message');
      
      setConversations(prev => {
        const currentConv = prev[selectedUser] || [];
        return {
          ...prev,
          [selectedUser]: currentConv.filter(msg => !msg.sending)
        };
      });
    });

    socket.on('instagram_message_received', (message) => {
      const senderUsername = message.from.username;
      
      const formattedMessage = {
        id: message.id,
        text: message.text,
        from: message.from.id,
        sender: senderUsername,
        timestamp: message.timestamp
      };
      
      setConversations(prev => {
        const existingConv = prev[senderUsername] || [];
        return {
          ...prev,
          [senderUsername]: [formattedMessage, ...existingConv]
        };
      });
      
      if (selectedUser !== senderUsername) {
        showNotification(`New message from @${senderUsername}`);
      }
    });

    socket.on('message_sent', (message) => {
      const otherUser = message.from === username ? message.to : message.from;
      setConversations(prev => ({
        ...prev,
        [otherUser]: [...(prev[otherUser] || []), message]
      }));
    });

    socket.on('user_typing_dm', (data) => {
      if (data.from === selectedUser) {
        setTypingUser(data.from);
      }
    });

    socket.on('user_stop_typing_dm', (data) => {
      if (data.from === selectedUser) {
        setTypingUser('');
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [username, selectedUser]);

  useEffect(() => {
    scrollToBottom();
  }, [conversations, selectedUser]);

  const handleInstagramLogin = async () => {
    try {
      const response = await fetch('http://localhost:5000/auth/instagram');
      const data = await response.json();
      window.location.href = data.authUrl;
    } catch (error) {
      console.error('Error initiating Instagram login:', error);
      showNotification('Failed to connect to Instagram. Please try again.');
    }
  };

  const fetchInstagramContacts = async () => {
    setLoadingContacts(true);
    try {
      const accountResponse = await fetch('http://localhost:5000/api/instagram/account');
      const accountData = await accountResponse.json();
      
      if (accountData.success) {
        setInstagramUser({
          ...instagramUser,
          instagramAccount: accountData.account
        });
      }
      
      const conversationsResponse = await fetch('http://localhost:5000/api/instagram/conversations');
      const conversationsData = await conversationsResponse.json();
      
      if (conversationsData.success && conversationsData.contacts) {
        setInstagramContacts(conversationsData.contacts);
        showNotification(`Loaded ${conversationsData.contacts.length} Instagram DM${conversationsData.contacts.length !== 1 ? 's' : ''}`);
      } else {
        showNotification('No Instagram conversations found.');
      }
    } catch (error) {
      console.error('Failed to fetch Instagram data:', error);
      showNotification('Could not load Instagram conversations');
    } finally {
      setLoadingContacts(false);
    }
  };

  const handleJoin = (e) => {
    e.preventDefault();
    if (username.trim() && socketRef.current) {
      const userData = {
        username: username,
        instagramId: instagramUser?.id || null,
        profilePicture: instagramUser?.profile_picture_url || null
      };
      
      socketRef.current.emit('join', userData);
      setIsJoined(true);
      
      fetchInstagramContacts();
    }
  };

  useEffect(() => {
    if (!selectedUser || !isJoined) return;

    const instagramContact = instagramContacts.find(c => c.username === selectedUser);
    
    if (instagramContact?.conversationId) {
      const interval = setInterval(async () => {
        try {
          const response = await fetch(`http://localhost:5000/api/instagram/conversation/${instagramContact.conversationId}/messages`);
          const data = await response.json();
          
          if (data.success && data.messages) {
            const appMessages = data.messages.map(msg => {
              const isFromSelf = msg.from.username === username || msg.from.id === instagramUser?.instagramAccount?.id;
              return {
                id: msg.id,
                text: msg.message,
                from: isFromSelf ? 'self' : msg.from.id,
                sender: isFromSelf ? username : selectedUser,
                timestamp: msg.created_time
              };
            });
            
            setConversations(prev => ({
              ...prev,
              [selectedUser]: appMessages
            }));
          }
        } catch (error) {
          console.error('Failed to refresh messages:', error);
        }
      }, 5000);
      
      return () => clearInterval(interval);
    }
  }, [selectedUser, isJoined, instagramContacts, username, instagramUser]);

  const handleSelectUser = async (user) => {
    setSelectedUser(user.username);
    
    if (user.conversationId) {
      try {
        const response = await fetch(`http://localhost:5000/api/instagram/conversation/${user.conversationId}/messages`);
        const data = await response.json();
        
        if (data.success && data.messages) {
          const appMessages = data.messages.map(msg => {
            const isFromSelf = msg.from.username === username || msg.from.id === instagramUser?.instagramAccount?.id;
            return {
              id: msg.id,
              text: msg.message,
              from: isFromSelf ? 'self' : msg.from.id,
              sender: isFromSelf ? username : user.username,
              timestamp: msg.created_time
            };
          });
          
          if (appMessages.length === 0 && user.demoMessages) {
            const demoMessages = user.demoMessages.map(msg => ({
              id: msg.id,
              text: msg.text,
              sender: msg.from === 'self' ? username : user.username,
              timestamp: msg.timestamp
            }));
            setConversations(prev => ({
              ...prev,
              [user.username]: demoMessages
            }));
          } else {
            setConversations(prev => ({
              ...prev,
              [user.username]: appMessages
            }));
          }
        } else if (user.demoMessages) {
          const demoMessages = user.demoMessages.map(msg => ({
            id: msg.id,
            text: msg.text,
            sender: msg.from === 'self' ? username : user.username,
            timestamp: msg.timestamp
          }));
          setConversations(prev => ({
            ...prev,
            [user.username]: demoMessages
          }));
        }
      } catch (error) {
        console.error('Failed to fetch Instagram messages:', error);
        
        if (user.demoMessages) {
          const demoMessages = user.demoMessages.map(msg => ({
            id: msg.id,
            text: msg.text,
            sender: msg.from === 'self' ? username : user.username,
            timestamp: msg.timestamp
          }));
          setConversations(prev => ({
            ...prev,
            [user.username]: demoMessages
          }));
        }
      }
    } else {
      if (socketRef.current) {
        socketRef.current.emit('get_conversation', {
          user1: username,
          user2: user.username
        });
      }
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (message.trim() && selectedUser) {
      const selectedContact = [...instagramContacts, ...users].find(u => u.username === selectedUser);
      
      if (selectedContact && selectedContact.id && selectedContact.id !== 'demo_user_1' && selectedContact.id !== 'demo_user_2' && selectedContact.id !== 'demo_user_3') {
        socketRef.current.emit('send_instagram_message', {
          recipientId: selectedContact.id,
          message: message,
          from: username
        });
        
        const newMessage = {
          id: 'temp_' + Date.now(),
          text: message,
          from: 'self',
          sender: username,
          timestamp: new Date().toISOString(),
          sending: true
        };
        
        setConversations(prev => ({
          ...prev,
          [selectedUser]: [newMessage, ...(prev[selectedUser] || [])]
        }));
        
        setMessage('');
      } else if (socketRef.current) {
        socketRef.current.emit('send_private_message', {
          from: username,
          to: selectedUser,
          text: message
        });
        setMessage('');
        socketRef.current.emit('stop_typing_dm', {
          from: username,
          to: selectedUser
        });
      }
    }
  };

  const handleTyping = (e) => {
    setMessage(e.target.value);
    
    if (socketRef.current && username && selectedUser) {
      socketRef.current.emit('typing_dm', {
        from: username,
        to: selectedUser
      });
      
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      
      typingTimeoutRef.current = setTimeout(() => {
        socketRef.current.emit('stop_typing_dm', {
          from: username,
          to: selectedUser
        });
      }, 1000);
    }
  };

  const formatTime = (timestamp) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  };

  if (!isJoined) {
    return (
      <div className="App">
        <div className="join-container">
          <div className="join-box">
            <h1>💬 InstaChat</h1>
            <p>Connect with Instagram or enter manually</p>
            
            {!instagramUser && !showManualEntry && (
              <div className="login-options">
                <button onClick={handleInstagramLogin} className="instagram-login-button">
                  <svg className="instagram-icon" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                  </svg>
                  Login with Instagram
                </button>
                <button onClick={() => setShowManualEntry(true)} className="manual-entry-button">
                  Enter Manually
                </button>
              </div>
            )}

            {(instagramUser || showManualEntry) && (
              <form onSubmit={handleJoin} className="join-form">
                {instagramUser && (
                  <div className="instagram-user-info">
                    <div className="ig-avatar">
                      {instagramUser.username.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="ig-username">@{instagramUser.username}</p>
                      <p className="ig-status">Connected with Instagram</p>
                    </div>
                  </div>
                )}
                
                {!instagramUser && (
                  <input
                    type="text"
                    placeholder="Your name..."
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={20}
                    className="username-input"
                  />
                )}
                
                <button type="submit" className="join-button">
                  Join Chat
                </button>
                
                {instagramUser && (
                  <button 
                    type="button" 
                    onClick={() => {
                      setInstagramUser(null);
                      setUsername('');
                    }} 
                    className="logout-button"
                  >
                    Use Different Account
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const currentMessages = selectedUser ? [...(conversations[selectedUser] || [])].reverse() : [];

  return (
    <div className="App">
      <div className="dm-container">
        <div className="users-sidebar">
          <div className="sidebar-header">
            <div className="sidebar-user-profile">
              {instagramUser?.instagramAccount?.profile_picture_url ? (
                <img 
                  src={instagramUser.instagramAccount.profile_picture_url} 
                  alt={username}
                  className="sidebar-profile-pic"
                />
              ) : (
                <div className="sidebar-avatar">
                  {username.charAt(0).toUpperCase()}
                </div>
              )}
              <div>
                <h3>{username}</h3>
                <p>Messages</p>
              </div>
            </div>
          </div>
          <div className="users-list">
            {loadingContacts && (
              <div className="loading-contacts">
                <p>Loading Instagram contacts...</p>
              </div>
            )}
            
            {instagramContacts.length > 0 && (
              <>
                <div className="contacts-section-header">
                  <span>📱 Instagram DMs ({instagramContacts.length})</span>
                </div>
                {instagramContacts.map((contact) => (
                  <div
                    key={contact.id}
                    className={`user-item instagram-contact ${selectedUser === contact.username ? 'active' : ''}`}
                    onClick={() => handleSelectUser(contact)}
                  >
                    {contact.profilePicture ? (
                      <img 
                        src={contact.profilePicture} 
                        alt={contact.username}
                        className="user-avatar-img"
                      />
                    ) : (
                      <div className="user-avatar instagram">
                        {contact.username.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="user-details">
                      <span className="user-name">{contact.username}</span>
                      <span className="user-status">
                        {contact.lastMessage ? contact.lastMessage.substring(0, 30) + '...' : 'Start conversation'}
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}
            
            {users.length > 0 && (
              <>
                <div className="contacts-section-header">
                  <span>💬 App Users ({users.length})</span>
                </div>
                {users.map((user) => (
                  <div
                    key={user.socketId}
                    className={`user-item ${selectedUser === user.username ? 'active' : ''}`}
                    onClick={() => handleSelectUser(user)}
                  >
                    {user.profilePicture ? (
                      <img 
                        src={user.profilePicture} 
                        alt={user.username}
                        className="user-avatar-img"
                      />
                    ) : (
                      <div className="user-avatar">
                        {user.username.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="user-details">
                      <span className="user-name">{user.username}</span>
                      <span className="user-status">
                        {user.instagramId ? '🌟 Instagram' : 'Active now'}
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}
            
            {users.length === 0 && instagramContacts.length === 0 && !loadingContacts && (
              <div className="no-users">
                <p>No contacts</p>
                <p className="hint">Your Instagram DMs will appear here</p>
              </div>
            )}
          </div>
        </div>

        <div className="chat-area">
          {!selectedUser ? (
            <div className="no-chat-selected">
              <div className="no-chat-content">
                <div className="message-icon">💬</div>
                <h2>Your Messages</h2>
                <p>Select a conversation from the left to start chatting</p>
              </div>
            </div>
          ) : (
            <>
              <div className="chat-header">
                <div className="header-user-info">
                  {(() => {
                    const appUser = users.find(u => u.username === selectedUser);
                    const igContact = instagramContacts.find(c => c.username === selectedUser);
                    const profilePic = appUser?.profilePicture || igContact?.profilePicture;
                    
                    return profilePic ? (
                      <img 
                        src={profilePic} 
                        alt={selectedUser}
                        className="user-avatar-img small"
                      />
                    ) : (
                      <div className="user-avatar small">
                        {selectedUser.charAt(0).toUpperCase()}
                      </div>
                    );
                  })()}
                  <div>
                    <h3>{selectedUser}</h3>
                    <p className="status">
                      {instagramContacts.find(c => c.username === selectedUser) ? '📱 Instagram DM' : 
                       users.find(u => u.username === selectedUser)?.instagramId ? '🌟 Instagram User' : 'Active now'}
                    </p>
                  </div>
                </div>
              </div>

              {notification && (
                <div className="notification">{notification}</div>
              )}

              <div className="messages-container">
                {currentMessages.length === 0 ? (
                  <div className="no-messages">
                    <p>No messages yet. Start the conversation!</p>
                  </div>
                ) : (
                  currentMessages.map((msg, index) => {
                    const isOwnMessage = msg.from === 'self' || msg.from === username || msg.sender === username;
                    
                    const previousMsg = index > 0 ? currentMessages[index - 1] : null;
                    const previousIsOwn = previousMsg ? 
                      (previousMsg.from === 'self' || previousMsg.from === username || previousMsg.sender === username) : 
                      null;
                    const isGrouped = previousMsg && (isOwnMessage === previousIsOwn);
                    
                    return (
                      <div
                        key={msg.id}
                        className={`message-wrapper ${isOwnMessage ? 'message-sent' : 'message-received'} ${isGrouped ? 'grouped' : 'first-in-group'}`}
                      >
                        <div className={`message-bubble ${isOwnMessage ? 'bubble-sent' : 'bubble-received'}`}>
                          <div className="message-text">{msg.text}</div>
                          <div className="message-meta">
                            <span className="message-time">{formatTime(msg.timestamp)}</span>
                            {msg.sending && <span className="message-status">⏱️</span>}
                            {!msg.sending && isOwnMessage && <span className="message-status">✓</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {typingUser && (
                <div className="typing-indicator">
                  {typingUser} is typing<span className="typing-dots">...</span>
                </div>
              )}

              <form onSubmit={handleSendMessage} className="message-form">
                <input
                  type="text"
                  placeholder={`Message ${selectedUser}...`}
                  value={message}
                  onChange={handleTyping}
                  className="message-input"
                />
                <button type="submit" className="send-button" disabled={!message.trim()}>
                  Send
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
