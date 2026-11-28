import { ENV } from '../../../config/env';
import { AIProvider } from './AIProvider';
import { MockAIProvider } from './MockAIProvider';
import {
  ConversationTurn,
  ToolDefinition,
  AIResponse,
  AIToolCall,
  AIProviderConfig,
} from '../aiTypes';

/**
 * Google Gemini Provider via SONORA AI Gateway
 *
 * CRITICAL SECURITY INVARIANT:
 * - This client communicates ONLY with the trusted SONORA AI Gateway.
 * - The Gemini API key is NEVER stored or handled on the mobile device.
 * - All tool calls returned by Gemini are treated as requests and independently
 *   validated by the mobile application policy engine.
 */
export class GeminiProvider implements AIProvider {
  readonly name = 'GeminiProvider';
  private gatewayUrl: string;
  private gatewayAuthToken: string;
  private timeoutMs: number;
  private fallbackProvider: MockAIProvider;

  constructor(config: AIProviderConfig = {}) {
    this.gatewayUrl = (
      config.gatewayUrl ||
      config.baseUrl ||
      ENV.aiGatewayUrl
    ).replace(/\/+$/, '');
    this.gatewayAuthToken = config.gatewayAuthToken || ENV.aiGatewayToken;
    this.timeoutMs = config.timeoutMs || 15000;
    this.fallbackProvider = new MockAIProvider();
  }

  isConfigured(): boolean {
    return Boolean(this.gatewayUrl && this.gatewayUrl.trim().length > 0);
  }

  getGatewayUrl(): string {
    return this.gatewayUrl;
  }

  async generateResponse(
    messages: ConversationTurn[],
    tools: ToolDefinition[],
    context?: Record<string, unknown>
  ): Promise<AIResponse> {
    if (!this.isConfigured()) {
      return this.fallbackProvider.generateResponse(messages, tools, context);
    }

    const payloadMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role,
        content: m.content,
        toolCallId: m.toolCallId,
        name: m.toolName,
      }));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.gatewayUrl}/v1/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.gatewayAuthToken}`,
          'x-sonora-client': 'mobile-app',
        },
        body: JSON.stringify({
          messages: payloadMessages,
          tools,
          context,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        // Fall back gracefully to conversational handler
        const fallback = await this.fallbackProvider.generateResponse(messages, tools, context);
        return { ...fallback, isOfflineFallback: true };
      }

      const data = (await response.json()) as {
        text?: string;
        toolCalls?: AIToolCall[];
        intent?: string;
        suggestedQuickReplies?: string[];
      };

      return {
        text: data.text || '',
        toolCalls: data.toolCalls,
        intent: (data.intent as any) || undefined,
        suggestedQuickReplies: data.suggestedQuickReplies,
      };
    } catch {
      // If gateway is offline, unreachable on LAN, or times out, seamlessly fall back
      const fallback = await this.fallbackProvider.generateResponse(messages, tools, context);
      return { ...fallback, isOfflineFallback: true };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
