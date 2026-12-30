// Aviso hablado de los Yape recibidos (sintesis de voz del navegador, sin servicios externos)

export const textoYapeRecibido = (monto: number): string => {
    const centimosTotales = Math.round(monto * 100);
    const soles = Math.floor(centimosTotales / 100);
    const centimos = centimosTotales % 100;
    const textoSoles = `${soles} ${soles === 1 ? 'sol' : 'soles'}`;
    const textoCentimos = `${centimos} ${centimos === 1 ? 'céntimo' : 'céntimos'}`;
    if (centimos === 0) return `Yape recibido de ${textoSoles}`;
    return `Yape recibido de ${soles > 0 ? `${textoSoles} con ${textoCentimos}` : textoCentimos}`;
};

// El navegador no deja sonar una pagina recien cargada hasta que alguien la toque
export const vozBloqueada = (): boolean =>
    typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive === false;

export const hablar = (texto: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const mensaje = new SpeechSynthesisUtterance(texto);
    const voces = window.speechSynthesis.getVoices();
    const voz = voces.find(v => /^es[-_]PE/i.test(v.lang))
        ?? voces.find(v => /^es[-_](MX|US|419|CO|CL|AR)/i.test(v.lang))
        ?? voces.find(v => /^es/i.test(v.lang));
    if (voz) mensaje.voice = voz;
    mensaje.lang = voz?.lang ?? 'es-PE';
    window.speechSynthesis.speak(mensaje);
};
