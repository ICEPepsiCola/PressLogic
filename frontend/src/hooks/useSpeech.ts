import { useEffect, useRef, useState } from "react";

export function useSpeech(onTranscript: (text: string) => void) {
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const holdingRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const [supported, setSupported] = useState(true);
  const [holding, setHolding] = useState(false);
  const [listenState, setListenState] = useState(
    "未在录音。点一次开始，再点一次结束。浏览器不支持语音时，请用下方文字。"
  );

  useEffect(() => {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      setSupported(false);
      setListenState("当前浏览器不支持语音识别，请直接输入文字。");
      return undefined;
    }
    const recognition = new Speech();
    recognition.lang = "zh-CN";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.onresult = (event) => {
      let text = "";
      for (const result of event.results) text += result[0].transcript;
      onTranscriptRef.current(text);
    };
    recognition.onerror = () => {
      holdingRef.current = false;
      setHolding(false);
      setListenState("语音识别失败，请改用文字输入。");
    };
    recognition.onend = () => {
      if (holdingRef.current) {
        holdingRef.current = false;
        setHolding(false);
        setListenState("已停止。确认文字后交给 Nota 处理。");
      }
    };
    recognitionRef.current = recognition;
    return () => {
      holdingRef.current = false;
      recognition.stop();
    };
  }, []);

  function toggleTalk() {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    if (holdingRef.current) {
      recognition.stop();
      holdingRef.current = false;
      setHolding(false);
      setListenState("已停止。确认文字后交给 Nota 处理。");
      return;
    }
    holdingRef.current = true;
    setHolding(true);
    setListenState("正在听…再点一次结束。");
    recognition.start();
  }

  return { supported, holding, listenState, toggleTalk };
}
