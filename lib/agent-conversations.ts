/**
 * Agent Conversation System
 * Manages conversation history between leader and agents
 * Supports message typing, timestamps, and task associations
 */

export type MessageType = 'instruction' | 'command' | 'result' | 'status' | 'approval' | 'rejection' | 'feedback';

export interface ConversationMessage {
  id: string;
  agentId: string;
  sender: 'leader' | 'agent'; // Who sent the message
  type: MessageType;
  content: string;
  timestamp: number;
  taskId?: string; // Associated task if any
  terminalOutput?: string; // CLI command output
  approved?: boolean; // For approval messages
  metadata?: Record<string, unknown>;
}

export interface AgentConversation {
  agentId: string;
  leaderId: string;
  messages: ConversationMessage[];
  lastMessageAt: number;
  totalMessages: number;
}

// localStorage keys
const CONVERSATIONS_KEY = 'opencode-agent-conversations';
const CONVERSATION_PREFIX = 'opencode-conversation-';

/**
 * Load all conversations from localStorage
 */
export function loadConversations(): Record<string, AgentConversation> {
  if (typeof window === 'undefined') return {};

  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.error('Failed to load conversations:', e);
    return {};
  }
}

/**
 * Load a specific agent's conversation
 */
export function loadConversation(agentId: string): AgentConversation | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = localStorage.getItem(`${CONVERSATION_PREFIX}${agentId}`);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    console.error(`Failed to load conversation for agent ${agentId}:`, e);
    return null;
  }
}

/**
 * Save conversation to localStorage
 */
export function saveConversation(
  agentId: string,
  conversation: AgentConversation
): void {
  if (typeof window === 'undefined') return;

  try {
    localStorage.setItem(`${CONVERSATION_PREFIX}${agentId}`, JSON.stringify(conversation));

    // Update index
    const all = loadConversations();
    all[agentId] = {
      agentId: conversation.agentId,
      leaderId: conversation.leaderId,
      messages: [], // Don't store full messages in index
      lastMessageAt: conversation.lastMessageAt,
      totalMessages: conversation.totalMessages,
    };
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(all));
  } catch (e) {
    console.error(`Failed to save conversation for agent ${agentId}:`, e);
  }
}

/**
 * Add a message to an agent's conversation
 */
export function addMessage(
  agentId: string,
  leaderId: string,
  message: Omit<ConversationMessage, 'id'>
): ConversationMessage {
  const conversation = loadConversation(agentId) || {
    agentId,
    leaderId,
    messages: [],
    lastMessageAt: 0,
    totalMessages: 0,
  };

  const newMessage: ConversationMessage = {
    ...message,
    id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
  };

  conversation.messages.push(newMessage);
  conversation.lastMessageAt = newMessage.timestamp;
  conversation.totalMessages = conversation.messages.length;

  saveConversation(agentId, conversation);
  return newMessage;
}

/**
 * Get messages of a specific type from a conversation
 */
export function getMessagesByType(
  agentId: string,
  type: MessageType
): ConversationMessage[] {
  const conversation = loadConversation(agentId);
  if (!conversation) return [];

  return conversation.messages.filter((msg) => msg.type === type);
}

/**
 * Get messages by sender
 */
export function getMessagesBySender(
  agentId: string,
  sender: 'leader' | 'agent'
): ConversationMessage[] {
  const conversation = loadConversation(agentId);
  if (!conversation) return [];

  return conversation.messages.filter((msg) => msg.sender === sender);
}

/**
 * Get messages after a specific timestamp
 */
export function getMessagesAfter(
  agentId: string,
  timestamp: number
): ConversationMessage[] {
  const conversation = loadConversation(agentId);
  if (!conversation) return [];

  return conversation.messages.filter((msg) => msg.timestamp > timestamp);
}

/**
 * Update a message (e.g., mark as approved)
 */
export function updateMessage(
  agentId: string,
  messageId: string,
  updates: Partial<ConversationMessage>
): ConversationMessage | null {
  const conversation = loadConversation(agentId);
  if (!conversation) return null;

  const messageIndex = conversation.messages.findIndex((m) => m.id === messageId);
  if (messageIndex === -1) return null;

  conversation.messages[messageIndex] = {
    ...conversation.messages[messageIndex],
    ...updates,
  };

  saveConversation(agentId, conversation);
  return conversation.messages[messageIndex];
}

/**
 * Clear conversation for an agent
 */
export function clearConversation(agentId: string): void {
  if (typeof window === 'undefined') return;

  try {
    localStorage.removeItem(`${CONVERSATION_PREFIX}${agentId}`);
    const all = loadConversations();
    delete all[agentId];
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(all));
  } catch (e) {
    console.error(`Failed to clear conversation for agent ${agentId}:`, e);
  }
}

/**
 * Get all conversations with summary
 */
export function getAllConversationsSummary(): Array<{
  agentId: string;
  leaderId: string;
  lastMessageAt: number;
  totalMessages: number;
}> {
  const conversations = loadConversations();
  return Object.values(conversations).map((conv) => ({
    agentId: conv.agentId,
    leaderId: conv.leaderId,
    lastMessageAt: conv.lastMessageAt,
    totalMessages: conv.totalMessages,
  }));
}
