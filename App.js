import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  NativeEventEmitter,
  NativeModules,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

const { ScreenDetector } = NativeModules;
const detectorEvents = ScreenDetector ? new NativeEventEmitter(ScreenDetector) : null;
const DEFAULT_DELAY_MS = 1000;

const makeId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const ACTION_TYPES = [
  { type: 'tap', label: 'Clic', icon: '●' },
  { type: 'longPress', label: 'Appui long', icon: '◉' },
  { type: 'swipe', label: 'Glissement', icon: '↔' },
  { type: 'pause', label: 'Pause', icon: '◷' },
  { type: 'text', label: 'Saisie texte', icon: 'T' },
];

export default function App() {
  const [screen, setScreen] = useState('macros');
  const [macros, setMacros] = useState([]);
  const [activeMacroId, setActiveMacroId] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  const [templateName, setTemplateName] = useState('');
  const [targetText, setTargetText] = useState('');
  const [threshold, setThreshold] = useState('80');
  const [delay, setDelay] = useState(String(DEFAULT_DELAY_MS));
  const [isDetecting, setIsDetecting] = useState(false);
  const [runningMacroId, setRunningMacroId] = useState(null);
  const [lastDetection, setLastDetection] = useState(null);
  const [nativeReady] = useState(Boolean(ScreenDetector));
  const subscriptionsRef = useRef([]);

  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );
  const activeMacro = useMemo(
    () => macros.find((item) => item.id === activeMacroId) || null,
    [macros, activeMacroId]
  );

  useEffect(() => {
    loadTemplates();
    loadMacros();
    if (!detectorEvents) return undefined;
    subscriptionsRef.current = [
      detectorEvents.addListener('templateSaved', handleTemplateSaved),
      detectorEvents.addListener('templatesLoaded', handleTemplatesLoaded),
      detectorEvents.addListener('detectionResult', setLastDetection),
      detectorEvents.addListener('detectionStarted', () => setIsDetecting(true)),
      detectorEvents.addListener('detectionStopped', () => setIsDetecting(false)),
      detectorEvents.addListener('detectorError', handleNativeError),
    ];
    return () => {
      subscriptionsRef.current.forEach((subscription) => subscription.remove());
      subscriptionsRef.current = [];
    };
  }, []);

  const handleNativeError = ({ message }) => Alert.alert('Erreur Android', message || 'Une erreur inconnue est survenue.');
  const requireNativeModule = () => {
    if (!ScreenDetector) {
      Alert.alert('Module Android requis', 'Le module natif Android est indisponible.');
      return false;
    }
    return true;
  };

  const loadTemplates = async () => {
    if (!ScreenDetector?.getTemplates) return;
    try { handleTemplatesLoaded({ templates: (await ScreenDetector.getTemplates()) || [] }); }
    catch (error) { handleNativeError({ message: error.message }); }
  };
  const loadMacros = async () => {
    if (!ScreenDetector?.getMacros) return;
    try {
      const value = await ScreenDetector.getMacros();
      const parsed = JSON.parse(value || '[]');
      setMacros(Array.isArray(parsed) ? parsed : []);
    } catch (error) { handleNativeError({ message: error.message }); }
  };
  const handleTemplatesLoaded = ({ templates: savedTemplates = [] }) => {
    setTemplates(savedTemplates);
    setSelectedTemplateId((currentId) => currentId && savedTemplates.some((item) => item.id === currentId) ? currentId : savedTemplates[0]?.id || null);
  };
  const handleTemplateSaved = ({ template }) => {
    if (!template) return;
    setTemplates((current) => [template, ...current.filter((item) => item.id !== template.id)]);
    setSelectedTemplateId(template.id);
    setTemplateName('');
  };

  const persistMacros = (next) => {
    setMacros(next);
    if (ScreenDetector?.saveMacros) ScreenDetector.saveMacros(JSON.stringify(next)).catch((error) => handleNativeError({ message: error.message }));
  };
  const createMacro = () => {
    const macro = { id: makeId('macro'), name: 'Nouvelle macro', enabled: true, actions: [] };
    persistMacros([macro, ...macros]);
    setActiveMacroId(macro.id);
    setScreen('editor');
  };
  const updateActiveMacro = (changes) => {
    if (!activeMacro) return;
    persistMacros(macros.map((item) => item.id === activeMacro.id ? { ...item, ...changes } : item));
  };
  const renameMacro = (name) => updateActiveMacro({ name });
  const deleteMacro = (macro) => Alert.alert('Supprimer la macro ?', `« ${macro.name} » sera supprimée.`, [
    { text: 'Annuler', style: 'cancel' },
    { text: 'Supprimer', style: 'destructive', onPress: () => {
      const next = macros.filter((item) => item.id !== macro.id);
      persistMacros(next);
      if (activeMacroId === macro.id) { setActiveMacroId(null); setScreen('macros'); }
    } },
  ]);
  const toggleMacro = (macro) => persistMacros(macros.map((item) => item.id === macro.id ? { ...item, enabled: !item.enabled } : item));
  const runMacro = async (macro) => {
    if (!requireNativeModule() || !ScreenDetector.startMacro) return;
    if (!macro.enabled) { Alert.alert('Macro désactivée', 'Activez cette macro avant de la lancer.'); return; }
    try {
      await ScreenDetector.startMacro(JSON.stringify(macro), 1);
      setRunningMacroId(macro.id);
    } catch (error) { handleNativeError({ message: error.message }); }
  };
  const stopMacro = async () => {
    try { if (ScreenDetector?.stopMacro) await ScreenDetector.stopMacro(); setRunningMacroId(null); }
    catch (error) { handleNativeError({ message: error.message }); }
  };
  const addAction = (type) => {
    const definition = ACTION_TYPES.find((item) => item.type === type);
    const action = { id: makeId('action'), type, label: definition.label, x: 500, y: 500, duration: type === 'pause' ? 1000 : 300, text: type === 'text' ? '' : undefined };
    updateActiveMacro({ actions: [...(activeMacro?.actions || []), action] });
  };
  const updateAction = (actionId, changes) => updateActiveMacro({ actions: (activeMacro?.actions || []).map((item) => item.id === actionId ? { ...item, ...changes } : item) });
  const removeAction = (actionId) => updateActiveMacro({ actions: (activeMacro?.actions || []).filter((item) => item.id !== actionId) });
  const moveAction = (index, direction) => {
    const actions = [...(activeMacro?.actions || [])];
    const destination = index + direction;
    if (destination < 0 || destination >= actions.length) return;
    [actions[index], actions[destination]] = [actions[destination], actions[index]];
    updateActiveMacro({ actions });
  };

  const captureTemplate = async () => {
    if (!requireNativeModule() || !ScreenDetector.startTemplateCapture) return;
    try { await ScreenDetector.startTemplateCapture({ name: templateName.trim() || `Image ${templates.length + 1}` }); }
    catch (error) { handleNativeError({ message: error.message }); }
  };
  const captureSearchRegion = async () => {
    if (!requireNativeModule() || !ScreenDetector.startSearchRegionCapture) return;
    try { await ScreenDetector.startSearchRegionCapture(); Alert.alert('Zone enregistrée', 'La zone de recherche est sauvegardée.'); }
    catch (error) { handleNativeError({ message: error.message }); }
  };
  const startDetection = async () => {
    const requestedText = targetText.trim();
    if (!selectedTemplate && !requestedText) { Alert.alert('Détection non configurée', 'Sélectionnez une image ou saisissez le texte à détecter.'); return; }
    if (!requireNativeModule() || !ScreenDetector.startDetection) return;
    const parsedThreshold = Number(threshold) / 100;
    const parsedDelay = Number(delay);
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0.5 || parsedThreshold > 1) { Alert.alert('Seuil invalide', 'Utilisez une valeur entre 50 et 100 %.'); return; }
    if (!Number.isFinite(parsedDelay) || parsedDelay < 100) { Alert.alert('Délai invalide', 'Le délai doit être supérieur ou égal à 100 ms.'); return; }
    try {
      setLastDetection(null);
      await ScreenDetector.startDetection({ templateId: selectedTemplate?.id || '', targetText: requestedText, threshold: parsedThreshold, delayMs: parsedDelay, clickOnMatch: true });
      setIsDetecting(true);
    } catch (error) { handleNativeError({ message: error.message }); }
  };
  const stopDetection = async () => {
    try { if (ScreenDetector?.stopDetection) await ScreenDetector.stopDetection(); setIsDetecting(false); }
    catch (error) { handleNativeError({ message: error.message }); }
  };
  const openAccessibilitySettings = async () => {
    if (!requireNativeModule() || !ScreenDetector.openAccessibilitySettings) return;
    try { await ScreenDetector.openAccessibilitySettings(); } catch (error) { handleNativeError({ message: error.message }); }
  };
  const deleteTemplate = (template) => Alert.alert('Supprimer cette image ?', `« ${template.name} » sera supprimée.`, [
    { text: 'Annuler', style: 'cancel' },
    { text: 'Supprimer', style: 'destructive', onPress: async () => {
      try { if (ScreenDetector?.deleteTemplate) await ScreenDetector.deleteTemplate(template.id); } catch (error) { handleNativeError({ message: error.message }); }
      const remaining = templates.filter((item) => item.id !== template.id);
      setTemplates(remaining); if (selectedTemplateId === template.id) setSelectedTemplateId(remaining[0]?.id || null);
    } },
  ]);

  const renderMacroCard = (macro) => (
    <TouchableOpacity key={macro.id} style={styles.macroCard} onPress={() => { setActiveMacroId(macro.id); setScreen('editor'); }}>
      <View style={styles.macroIcon}><Text style={styles.macroIconText}>☷</Text></View>
      <View style={styles.macroInfo}><Text style={styles.macroName}>{macro.name}</Text><Text style={styles.macroMeta}>{macro.actions.length} action{macro.actions.length === 1 ? '' : 's'} · {macro.enabled ? 'Activée' : 'Désactivée'}</Text></View>
      <TouchableOpacity style={styles.runButton} onPress={() => runMacro(macro)}><Text style={styles.runButtonText}>▶</Text></TouchableOpacity>
      <TouchableOpacity style={[styles.switch, macro.enabled && styles.switchOn]} onPress={() => toggleMacro(macro)}><View style={[styles.switchThumb, macro.enabled && styles.switchThumbOn]} /></TouchableOpacity>
    </TouchableOpacity>
  );

  const renderEditor = () => (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.pageHeader}><TouchableOpacity onPress={() => setScreen('macros')}><Text style={styles.back}>‹</Text></TouchableOpacity><View style={styles.pageHeaderTitle}><Text style={styles.title}>Éditer la macro</Text><Text style={styles.subtitle}>Construisez votre séquence d’actions</Text></View></View>
      <View style={styles.panel}><Text style={styles.settingLabel}>Nom de la macro</Text><TextInput value={activeMacro?.name || ''} onChangeText={renameMacro} style={styles.input} placeholder="Nom de la macro" placeholderTextColor="#64748b" /><TouchableOpacity style={styles.primaryButton} onPress={() => updateActiveMacro({ enabled: !activeMacro.enabled })}><Text style={styles.buttonText}>{activeMacro?.enabled ? 'Macro activée' : 'Macro désactivée'}</Text></TouchableOpacity></View>
      <View style={styles.panel}><Text style={styles.sectionTitle}>Ajouter une action</Text><View style={styles.actionGrid}>{ACTION_TYPES.map((item) => <TouchableOpacity key={item.type} style={styles.actionButton} onPress={() => addAction(item.type)}><Text style={styles.actionIcon}>{item.icon}</Text><Text style={styles.actionButtonText}>{item.label}</Text></TouchableOpacity>)}</View></View>
      <View style={styles.panel}><Text style={styles.sectionTitle}>Séquence ({activeMacro?.actions.length || 0})</Text>{!activeMacro?.actions.length && <Text style={styles.emptyHelp}>Ajoutez une action pour commencer.</Text>}{(activeMacro?.actions || []).map((action, index) => <View key={action.id} style={styles.actionCard}><View style={styles.actionTop}><Text style={styles.actionIndex}>{index + 1}</Text><Text style={styles.actionName}>{action.label}</Text><TouchableOpacity onPress={() => moveAction(index, -1)}><Text style={styles.actionControl}>↑</Text></TouchableOpacity><TouchableOpacity onPress={() => moveAction(index, 1)}><Text style={styles.actionControl}>↓</Text></TouchableOpacity><TouchableOpacity onPress={() => removeAction(action.id)}><Text style={styles.deleteText}>×</Text></TouchableOpacity></View>{action.type === 'text' ? <TextInput value={action.text || ''} onChangeText={(text) => updateAction(action.id, { text })} style={styles.input} placeholder="Texte à saisir" placeholderTextColor="#64748b" /> : action.type !== 'pause' && <View style={styles.settingsRow}><View style={styles.settingItem}><Text style={styles.settingLabel}>X</Text><TextInput value={String(action.x)} onChangeText={(value) => updateAction(action.id, { x: Number(value) || 0 })} keyboardType="numeric" style={styles.smallInput} /></View><View style={styles.settingItem}><Text style={styles.settingLabel}>Y</Text><TextInput value={String(action.y)} onChangeText={(value) => updateAction(action.id, { y: Number(value) || 0 })} keyboardType="numeric" style={styles.smallInput} /></View></View>}<Text style={styles.actionDelay}>Durée / pause : {action.duration} ms</Text><TextInput value={String(action.duration)} onChangeText={(value) => updateAction(action.id, { duration: Number(value) || 0 })} keyboardType="numeric" style={styles.smallInput} /></View>)}</View>
    </ScrollView>
  );

  const renderDetection = () => (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.pageHeader}><TouchableOpacity onPress={() => setScreen('macros')}><Text style={styles.back}>‹</Text></TouchableOpacity><View style={styles.pageHeaderTitle}><Text style={styles.title}>Détection</Text><Text style={styles.subtitle}>Image et texte en temps réel</Text></View><View style={[styles.statusDot, nativeReady ? styles.statusReady : styles.statusMissing]} /></View>
      <View style={styles.panel}><Text style={styles.sectionTitle}>Image modèle</Text><TextInput value={templateName} onChangeText={setTemplateName} placeholder="Nom de l’image" placeholderTextColor="#64748b" style={styles.input} /><TouchableOpacity style={styles.primaryButton} onPress={captureTemplate}><Text style={styles.buttonText}>Capturer avec la boîte flottante</Text></TouchableOpacity>{templates.map((item) => <TouchableOpacity key={item.id} style={[styles.templateRow, item.id === selectedTemplateId && styles.templateRowSelected]} onPress={() => setSelectedTemplateId(item.id)}>{item.previewUri || item.uri ? <Image source={{ uri: item.previewUri || item.uri }} style={styles.previewSmall} /> : <View style={styles.previewSmall} />}<Text style={styles.templateName}>{item.name}</Text><Text style={styles.templateMeta}>{item.id === selectedTemplateId ? 'Sélectionnée' : 'Sélectionner'}</Text><TouchableOpacity onPress={() => deleteTemplate(item)}><Text style={styles.deleteText}>×</Text></TouchableOpacity></TouchableOpacity>)}</View>
      <View style={styles.panel}><Text style={styles.sectionTitle}>Zone de recherche</Text><Text style={styles.helpText}>La boîte flottante sert à limiter l’analyse à une partie de l’écran.</Text><TouchableOpacity style={styles.secondaryButton} onPress={captureSearchRegion}><Text style={styles.buttonText}>Choisir la zone</Text></TouchableOpacity></View>
      <View style={styles.panel}><Text style={styles.sectionTitle}>Texte personnalisé</Text><TextInput value={targetText} onChangeText={setTargetText} placeholder="Exemple : Continuer" placeholderTextColor="#64748b" style={styles.input} /><Text style={styles.helpText}>Si ce champ est rempli, la détection OCR est utilisée.</Text><View style={styles.settingsRow}><View style={styles.settingItem}><Text style={styles.settingLabel}>Seuil image (%)</Text><TextInput value={threshold} onChangeText={setThreshold} keyboardType="numeric" style={styles.smallInput} /></View><View style={styles.settingItem}><Text style={styles.settingLabel}>Délai (ms)</Text><TextInput value={delay} onChangeText={setDelay} keyboardType="numeric" style={styles.smallInput} /></View></View><TouchableOpacity style={[styles.playButton, isDetecting && styles.stopButton]} onPress={isDetecting ? stopDetection : startDetection}><Text style={styles.buttonText}>{isDetecting ? '■ Arrêter' : '▶ Lancer la détection'}</Text></TouchableOpacity><TouchableOpacity style={styles.secondaryButton} onPress={openAccessibilitySettings}><Text style={styles.buttonText}>Activer les clics Android</Text></TouchableOpacity>{lastDetection && <View style={styles.resultBox}><Text style={styles.resultTitle}>Dernier résultat</Text><Text style={styles.resultText}>{lastDetection.found ? (lastDetection.text ? `Texte trouvé : ${lastDetection.text}` : 'Image trouvée') : (lastDetection.text ? `Texte non trouvé : ${lastDetection.text}` : 'Image non trouvée')}</Text><Text style={styles.resultText}>Position : X {lastDetection.x}, Y {lastDetection.y}</Text></View>}</View>
    </ScrollView>
  );

  return <SafeAreaView style={styles.safeArea}><StatusBar barStyle="light-content" backgroundColor="#0b1220" />{screen === 'editor' && activeMacro ? renderEditor() : screen === 'detection' ? renderDetection() : <ScrollView contentContainerStyle={styles.content}><View style={styles.header}><View><Text style={styles.title}>Mes macros</Text><Text style={styles.subtitle}>Automatisez vos actions Android</Text></View><View style={[styles.statusDot, nativeReady ? styles.statusReady : styles.statusMissing]} /></View><View style={styles.homeActions}><TouchableOpacity style={styles.primaryButton} onPress={createMacro}><Text style={styles.buttonText}>＋ Nouvelle macro</Text></TouchableOpacity><TouchableOpacity style={styles.secondaryButton} onPress={() => setScreen('detection')}><Text style={styles.buttonText}>◎ Outils de détection</Text></TouchableOpacity></View><Text style={styles.listTitle}>Macros ({macros.length})</Text>{macros.length ? macros.map(renderMacroCard) : <View style={styles.emptyBox}><Text style={styles.emptyText}>Aucune macro</Text><Text style={styles.emptyHelp}>Créez une macro puis ajoutez ses actions.</Text></View>}{macros.length > 0 && <TouchableOpacity style={styles.secondaryButton} onPress={() => { setActiveMacroId(macros[0].id); setScreen('editor'); }}><Text style={styles.buttonText}>Ouvrir l’éditeur</Text></TouchableOpacity>}{runningMacroId && <TouchableOpacity style={styles.stopMacroButton} onPress={stopMacro}><Text style={styles.buttonText}>■ Arrêter la macro</Text></TouchableOpacity>}</ScrollView>}</SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#0b1220' }, content: { padding: 16, paddingBottom: 40 }, header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 22 }, pageHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 22 }, pageHeaderTitle: { flex: 1, marginLeft: 12 }, back: { color: '#38bdf8', fontSize: 42, lineHeight: 42 }, title: { color: '#f8fafc', fontSize: 25, fontWeight: '800' }, subtitle: { color: '#94a3b8', fontSize: 13, marginTop: 4 }, statusDot: { width: 13, height: 13, borderRadius: 7 }, statusReady: { backgroundColor: '#22c55e' }, statusMissing: { backgroundColor: '#f59e0b' }, homeActions: { gap: 10, marginBottom: 24 }, panel: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 14 }, sectionTitle: { color: '#e2e8f0', fontSize: 16, fontWeight: '700', marginBottom: 10 }, helpText: { color: '#94a3b8', fontSize: 13, lineHeight: 19, marginBottom: 10 }, input: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10 }, primaryButton: { backgroundColor: '#2563eb', paddingVertical: 13, borderRadius: 8, alignItems: 'center' }, secondaryButton: { backgroundColor: '#475569', paddingVertical: 13, borderRadius: 8, alignItems: 'center', marginTop: 8 }, buttonText: { color: '#fff', fontWeight: '800', fontSize: 14 }, listTitle: { color: '#e2e8f0', fontSize: 18, fontWeight: '800', marginBottom: 10 }, emptyBox: { backgroundColor: '#111c31', borderRadius: 10, padding: 24, alignItems: 'center', marginBottom: 12 }, emptyText: { color: '#cbd5e1', fontWeight: '700', fontSize: 16 }, emptyHelp: { color: '#64748b', fontSize: 12, marginTop: 6, textAlign: 'center' }, macroCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 10 }, macroIcon: { width: 46, height: 46, borderRadius: 12, backgroundColor: '#16365a', alignItems: 'center', justifyContent: 'center' }, macroIconText: { color: '#7dd3fc', fontSize: 26 }, macroInfo: { flex: 1, marginHorizontal: 12 }, macroName: { color: '#f8fafc', fontSize: 16, fontWeight: '700' }, macroMeta: { color: '#94a3b8', fontSize: 12, marginTop: 5 }, runButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#059669', alignItems: 'center', justifyContent: 'center', marginRight: 8 }, runButtonText: { color: '#fff', fontWeight: '800' }, stopMacroButton: { backgroundColor: '#dc2626', paddingVertical: 13, borderRadius: 9, alignItems: 'center', marginTop: 14 }, switch: { width: 42, height: 24, borderRadius: 14, backgroundColor: '#334155', padding: 3 }, switchOn: { backgroundColor: '#059669' }, switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#cbd5e1' }, switchThumbOn: { alignSelf: 'flex-end', backgroundColor: '#fff' }, actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, actionButton: { width: '31%', minHeight: 68, backgroundColor: '#17253c', borderRadius: 9, alignItems: 'center', justifyContent: 'center', padding: 6 }, actionIcon: { color: '#38bdf8', fontSize: 22, fontWeight: '800' }, actionButtonText: { color: '#e2e8f0', fontSize: 11, textAlign: 'center', marginTop: 4 }, actionCard: { backgroundColor: '#17253c', borderRadius: 9, padding: 10, marginBottom: 9 }, actionTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 }, actionIndex: { color: '#38bdf8', fontWeight: '800', width: 24 }, actionName: { color: '#f8fafc', fontWeight: '700', flex: 1 }, actionControl: { color: '#94a3b8', fontSize: 20, paddingHorizontal: 7 }, deleteText: { color: '#fb7185', fontSize: 24, paddingHorizontal: 5 }, actionDelay: { color: '#94a3b8', fontSize: 12, marginBottom: 5 }, settingsRow: { flexDirection: 'row', gap: 12, marginBottom: 10 }, settingItem: { flex: 1 }, settingLabel: { color: '#94a3b8', fontSize: 12, marginBottom: 5 }, smallInput: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 10, paddingVertical: 9 }, playButton: { backgroundColor: '#059669', borderRadius: 9, paddingVertical: 15, alignItems: 'center', marginTop: 5 }, stopButton: { backgroundColor: '#dc2626' }, resultBox: { backgroundColor: '#0f2b25', borderColor: '#10b981', borderWidth: 1, borderRadius: 8, padding: 10, marginTop: 12 }, resultTitle: { color: '#6ee7b7', fontWeight: '800', marginBottom: 4 }, resultText: { color: '#d1fae5', fontSize: 13, marginTop: 2 }, templateRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomColor: '#263653', borderBottomWidth: 1 }, templateRowSelected: { backgroundColor: '#10263b' }, previewSmall: { width: 48, height: 48, borderRadius: 6, backgroundColor: '#020617' }, templateName: { color: '#f8fafc', flex: 1, marginHorizontal: 10, fontWeight: '700' }, templateMeta: { color: '#94a3b8', fontSize: 11, marginRight: 5 },
});
