'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { Bot, X, Send, Sparkles, ShieldAlert, PhoneCall, ChevronRight, Stethoscope } from 'lucide-react';
import { fetchApi, getAuthToken } from '@/lib/api';

interface Message {
  id: string;
  sender: 'user' | 'assistant' | 'system';
  content: string;
  citations?: string[];
  isEmergency?: boolean;
  suggestedAction?: {
    type: 'BOOK_DOCTOR' | 'EMERGENCY_AMBULANCE';
    label: string;
    href: string;
  };
}

export function AiDrawer() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      content:
        'Hello! I am your CuraBridge Clinical Assistant. Ask me about symptoms, verified doctor recommendations, or how our telehealth and emergency dispatch work.',
      citations: ['CuraBridge Clinical Protocols v1.2'],
    },
  ]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || loading) return;

    const userText = input.trim();
    setInput('');
    const userMsg: Message = { id: `u-${Date.now()}`, sender: 'user', content: userText };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const token = getAuthToken();
      if (token) {
        const data = await fetchApi<any>('/ai/chat', {
          method: 'POST',
          body: JSON.stringify({ message: userText }),
        });

        const citationLabels = Array.isArray(data.citations)
          ? data.citations.map((c: any) =>
              typeof c === 'string' ? c : `${c.source}${c.title ? ` (${c.title})` : ''}`,
            )
          : [];

        let suggestedAction: Message['suggestedAction'];
        if (data.isEmergency) {
          suggestedAction = {
            type: 'EMERGENCY_AMBULANCE',
            label: 'Dispatch Emergency Ambulance (112)',
            href: '/emergency',
          };
        } else if (data.toolCall?.arguments?.doctorId) {
          const args = data.toolCall.arguments;
          const isHold =
            data.toolCall.tool === 'hold_slot' && args.slotTime && args.holdToken;
          const deepLink = isHold
            ? `/doctors/${args.doctorId}?slot=${encodeURIComponent(args.slotTime)}&holdToken=${encodeURIComponent(args.holdToken)}`
            : `/doctors/${args.doctorId}`;
          suggestedAction = {
            type: 'BOOK_DOCTOR',
            label: isHold
              ? `Confirm Slot with ${args.doctorName || data.recommendedSpecialty || 'Doctor'}`
              : `Book ${args.doctorName || data.recommendedSpecialty || 'Doctor'}`,
            href: deepLink,
          };
        } else if (data.recommendedSpecialty) {
          suggestedAction = {
            type: 'BOOK_DOCTOR',
            label: `Consult ${data.recommendedSpecialty}`,
            href: `/doctors?specialty=${encodeURIComponent(data.recommendedSpecialty)}`,
          };
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            sender: 'assistant',
            isEmergency: Boolean(data.isEmergency),
            content: data.reply,
            citations: citationLabels,
            suggestedAction,
          },
        ]);
      } else {
        const data = await fetchApi<any>('/ai/triage', {
          method: 'POST',
          body: JSON.stringify({ query: userText }),
        });

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            sender: 'assistant',
            isEmergency: Boolean(data.isEmergency),
            content: data.isEmergency
              ? data.emergencyCard?.instructions ||
                'CRITICAL ALERT: Potential emergency detected. Dial 112 / 108 immediately.'
              : `Triage Urgency: ${data.urgencyLevel}. Recommended Specialty: ${data.recommendedSpecialty || 'General Medicine'}. Sign in to ask full RAG policy questions or use the live booking agent.`,
            citations: ['CuraBridge Clinical Triage Engine'],
            suggestedAction: data.isEmergency
              ? {
                  type: 'EMERGENCY_AMBULANCE',
                  label: 'Dispatch Emergency Ambulance (112)',
                  href: '/emergency',
                }
              : data.recommendedSpecialty
                ? {
                    type: 'BOOK_DOCTOR',
                    label: `Browse ${data.recommendedSpecialty} Doctors`,
                    href: `/doctors?specialty=${encodeURIComponent(data.recommendedSpecialty)}`,
                  }
                : undefined,
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: 'assistant',
          content:
            'The AI assistant service is temporarily unavailable. If this is an emergency, dial 112 immediately; otherwise you can browse verified specialists directly.',
          suggestedAction: {
            type: 'BOOK_DOCTOR',
            label: 'Browse Verified Doctors',
            href: '/doctors',
          },
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Floating Launcher Button (placed above mobile bottom CTA strips on small screens) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-24 md:bottom-6 right-5 z-40 flex items-center gap-2.5 px-4 py-3 rounded-full bg-[#14533C] dark:bg-emerald-600 hover:bg-[#0F3F2D] dark:hover:bg-emerald-500 text-white font-semibold shadow-xl shadow-emerald-950/20 hover:-translate-y-0.5 transition-all border border-white/10"
        >
          <Sparkles aria-hidden="true" className="w-4 h-4 text-emerald-200 dark:text-white" />
          <span className="text-xs sm:text-sm">Ask CuraBridge AI</span>
        </button>
      )}

      {/* Drawer */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="CuraBridge Clinical AI Assistant"
          className="fixed inset-y-0 right-0 z-50 w-full sm:w-[440px] bg-white/95 dark:bg-[#0b1220]/95 backdrop-blur-xl shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col animate-slide-left-fade"
        >
          {/* Header */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-900/60">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#14533C] text-white flex items-center justify-center shadow-sm">
                <Bot className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-display font-bold text-sm text-[#132238] dark:text-white flex items-center gap-2">
                  Clinical AI Assistant
                  <span className="text-[10px] uppercase font-bold bg-emerald-100 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-300 px-2 py-0.5 rounded-full">
                    RAG Active
                  </span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">Non-diagnostic safety triage &amp; booking</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl text-slate-500 hover:text-[#132238] dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close Assistant"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Messages Area */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                {msg.isEmergency ? (
                  <div className="w-full p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 shadow-sm text-rose-900 dark:text-rose-100 space-y-3">
                    <div className="flex items-center gap-2 font-bold text-rose-700 dark:text-rose-300">
                      <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                      <span>EMERGENCY PROTOCOL TRIGGERED</span>
                    </div>
                    <p className="text-xs leading-relaxed">{msg.content}</p>
                    <div className="flex flex-col gap-2 pt-1">
                      <a
                        href="tel:112"
                        className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition-colors"
                      >
                        <PhoneCall className="w-4 h-4" aria-hidden="true" />
                        Call National Emergency (112)
                      </a>
                      <Link
                        href="/emergency"
                        onClick={() => setIsOpen(false)}
                        className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold text-xs hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors"
                      >
                        Request Emergency Ambulance
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 leading-relaxed text-sm ${
                      msg.sender === 'user'
                        ? 'bg-[#14533C] text-white rounded-br-sm shadow-sm'
                        : 'bg-slate-100 dark:bg-slate-900 text-[#132238] dark:text-slate-200 rounded-bl-sm border border-slate-200/70 dark:border-slate-800'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>

                    {msg.citations && msg.citations.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap gap-1.5">
                        <span className="text-[11px] text-slate-500 font-medium mr-1">Sources:</span>
                        {msg.citations.map((cite, i) => (
                          <span
                            key={i}
                            className="text-[11px] bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md"
                          >
                            [{i + 1}] {cite}
                          </span>
                        ))}
                      </div>
                    )}

                    {msg.suggestedAction && (
                      <div className="mt-3 pt-1">
                        <Link
                          href={msg.suggestedAction.href}
                          onClick={() => setIsOpen(false)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-colors border border-emerald-200 dark:border-emerald-800"
                        >
                          <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
                          {msg.suggestedAction.label}
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-slate-500 text-xs italic p-2">
                <Sparkles className="w-4 h-4 animate-spin text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                Analyzing clinical protocols &amp; guidelines...
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Prompts */}
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex gap-2 overflow-x-auto text-xs text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setInput('I have had high fever and headache for 2 days.')}
              className="whitespace-nowrap px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#14533C] hover:text-[#14533C] dark:hover:text-emerald-300 transition-colors"
            >
              Fever &amp; Headache
            </button>
            <button
              type="button"
              onClick={() => setInput('Severe chest pain radiating to my left arm')}
              className="whitespace-nowrap px-3 py-1.5 rounded-full bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border border-rose-200 dark:border-rose-900 hover:bg-rose-100 transition-colors font-medium"
            >
              Emergency Test (Chest Pain)
            </button>
            <button
              type="button"
              onClick={() => setInput('Need a dermatologist for skin allergy in Kolkata')}
              className="whitespace-nowrap px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#14533C] hover:text-[#14533C] dark:hover:text-emerald-300 transition-colors"
            >
              Find Dermatologist
            </button>
          </div>

          {/* Input Form */}
          <form onSubmit={handleSend} className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center gap-2">
            <label htmlFor="ai-drawer-input" className="visually-hidden">
              Ask CuraBridge Clinical Assistant
            </label>
            <input
              id="ai-drawer-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask symptoms, doctors, or emergency rules..."
              className="flex-1 min-h-[44px] bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-[#198754] rounded-xl px-4 py-2.5 text-sm text-[#132238] dark:text-slate-200 placeholder-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim() || loading}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center p-3 rounded-xl bg-[#14533C] hover:bg-[#0F3F2D] text-white disabled:opacity-40 transition-colors"
              aria-label="Send clinical query"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
