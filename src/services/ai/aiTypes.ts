/**
 * SONORA AI Orchestrator Core Types
 * Defines interfaces, intents, workflow states, tool calling schemas,
 * and security constraints for the AI wallet companion.
 */

export type ConversationRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AIToolCall {
  id: string;
  name: string;
  parameters: Record<string, unknown>;
}

export interface AIToolResult {
  toolCallId: string;
  name: string;
  result?: unknown;
  error?: string;
}

export interface ConversationTurn {
  id: string;
  role: ConversationRole;
  content: string;
  toolCalls?: AIToolCall[];
  toolCallId?: string;
  /** Name of the tool whose result this turn carries (role === 'tool'). */
  toolName?: string;
  timestamp: number;
}

export type AIIntent =
  | 'create_wallet'
  | 'check_balance'
  | 'send_payment'
  | 'receive_funds'
  | 'list_contacts'
  | 'find_contact'
  | 'add_contact'
  | 'view_history'
  | 'explain_transaction'
  | 'repeat'
  | 'cancel'
  | 'stop'
  | 'help'
  | 'adjust_speech'
  | 'navigate'
  | 'confirm_choice'
  | 'confirm_payment'
  | 'affirm'
  | 'enable_usdc'
  | 'scan_qr'
  | 'request_payment'
  | 'save_recent_contact'
  | 'share_receipt'
  | 'set_language'
  | 'cash_out'
  | 'greeting'
  | 'general_query'
  | 'unknown';

export type AssistantVisualState = 'idle' | 'listening' | 'thinking' | 'speaking';

export type WorkflowStep =
  | 'idle'
  | 'collecting_payment_details'
  | 'disambiguating_recipient'
  | 'awaiting_review'
  | 'awaiting_authorization'
  | 'submitting_payment'
  | 'payment_completed'
  | 'payment_failed'
  | 'adding_contact';

export interface DisambiguationCandidate {
  id: string;
  name: string;
  address: string;
  index: number;
}

export interface PaymentDraftContext {
  recipient?: string;
  recipientName?: string;
  amount?: string;
  asset?: 'XLM' | 'USDC';
  memo?: string;
  fee?: string;
  transactionHash?: string;
  unsignedXdr?: string;
  isDisambiguating?: boolean;
  disambiguationCandidates?: DisambiguationCandidate[];
  missingFields?: ('recipient' | 'amount' | 'asset')[];
  /** True when the user has never sent a payment to this address before. */
  isFirstTimeRecipient?: boolean;
}

export interface AIResponse {
  text: string;
  toolCalls?: AIToolCall[];
  intent?: AIIntent;
  suggestedQuickReplies?: string[];
  workflowState?: WorkflowStep;
  isOfflineFallback?: boolean;
}

export interface ToolParameterProperty {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description: string;
  enum?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, ToolParameterProperty>;
    required?: string[];
  };
}

export interface AIProviderConfig {
  apiKey?: string;
  modelName?: string;
  baseUrl?: string;
  gatewayUrl?: string;
  gatewayAuthToken?: string;
  timeoutMs?: number;
}
