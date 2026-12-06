import { useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import * as Location from 'expo-location';
import { errorText, type GeocodeResult, type UserLocation } from '@grocery/client';
import { useAppState } from '../state/app-state';
import { deviceLocation, LOCATION_BLOCKED, LOCATION_EXPLANATION, LOCATION_FAILED, locationStep } from '../logic/location';
import { Button, Field, Notice, Row, Separator, Txt, styles } from '../ui/components';
import { space, useColors } from '../ui/theme';

/**
 * The two ways to say where the user is: the device location or an address. The location permission is asked for ONLY after a tap
 * on "השתמש במיקום שלי", and the first time only after a short explanation with its own "continue" button (HIG Privacy: ask in
 * context, explain why before the system prompt). Nothing is asked on launch; there is no background location.
 */
export function useLocationChooser(onChosen?: () => void) {
  const { api, setLocation } = useAppState();
  const [address, setAddress] = useState('');
  const [options, setOptions] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'explain' | 'blocked'>('none');

  function choose(loc: UserLocation) {
    setLocation(loc);
    setOptions([]);
    setPanel('none');
    onChosen?.();
  }

  async function locate() {
    setBusy(true);
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => Location.getLastKnownPositionAsync());
      if (pos) choose(deviceLocation(pos.coords));
      else setError(LOCATION_FAILED);
    } catch {
      setError(LOCATION_FAILED);
    } finally {
      setBusy(false);
    }
  }

  /** the tap on "השתמש במיקום שלי" (explained = the tap on the explanation's "continue") */
  async function useMyLocation(explained = false) {
    setError(null);
    try {
      let p = await Location.getForegroundPermissionsAsync();
      let step = locationStep(p, explained);
      if (step === 'explain') return setPanel('explain');
      if (step === 'request') {
        setPanel('none');
        p = await Location.requestForegroundPermissionsAsync();
        step = locationStep(p, true);
        if (step === 'request') return setError(LOCATION_FAILED); // "not now": the address field is right there
      }
      if (step === 'blocked') return setPanel('blocked');
      await locate();
    } catch {
      setError(LOCATION_FAILED);
    }
  }

  async function searchAddress() {
    const q = address.trim();
    if (q.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.geocode(q);
      // a single match is taken at once (one tap less); several are offered as a list
      if (r.items.length === 1) choose({ lat: r.items[0]!.location.lat, lng: r.items[0]!.location.lng, label: r.items[0]!.label });
      else setOptions(r.items);
      if (r.items.length === 0) setError('לא נמצאה כתובת. נסו לנסח אחרת (רחוב, עיר).');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return { address, setAddress, options, busy, error, panel, setPanel, useMyLocation, searchAddress, choose };
}

/** the device-location button with its explanation step, the address field, its matches and errors */
export function LocationChooser({ onChosen, inSheet, addressPlaceholder = 'הזינו כתובת או עיר' }: { onChosen?: () => void; inSheet?: boolean; addressPlaceholder?: string }) {
  const p = useLocationChooser(onChosen);
  const c = useColors(inSheet);
  return (
    <View style={{ gap: space.m }}>
      {p.panel === 'explain' ? (
        <View style={{ gap: space.m }} testID="location-explain">
          <Txt variant="headline" accessibilityRole="header">
            למה צריך את המיקום?
          </Txt>
          <Txt variant="subheadline">{LOCATION_EXPLANATION}</Txt>
          <Txt variant="footnote" tone="secondaryLabel">
            אחרי &quot;המשך&quot; המכשיר ישאל אם לאפשר גישה למיקום בזמן השימוש באפליקציה.
          </Txt>
          <View style={styles.noticeAction}>
            <Button kind="primary" label="המשך" onPress={() => void p.useMyLocation(true)} inSheet={inSheet} testID="location-continue" />
            <Button kind="plain" label="לא עכשיו" onPress={() => p.setPanel('none')} inSheet={inSheet} />
          </View>
        </View>
      ) : (
        <Button kind="primary" block icon="location" label="השתמש במיקום שלי" onPress={() => void p.useMyLocation()} disabled={p.busy} inSheet={inSheet} testID="use-my-location" />
      )}
      {p.panel === 'blocked' && (
        <Notice tone="warn" action={<Button label="פתיחת ההגדרות" onPress={() => void Linking.openSettings()} />}>
          {LOCATION_BLOCKED}
        </Notice>
      )}
      <Txt variant="footnote" tone="secondaryLabel" style={{ textAlign: 'center' }} importantForAccessibility="no" accessibilityElementsHidden>
        או
      </Txt>
      <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'center' }}>
        <Field
          inSheet={inSheet}
          value={p.address}
          onChangeText={p.setAddress}
          placeholder={addressPlaceholder}
          accessibilityLabel="כתובת או עיר"
          returnKeyType="search"
          onSubmitEditing={() => void p.searchAddress()}
          autoCorrect={false}
          style={{ flex: 1 }}
          testID="address-field"
        />
        <Button label="חיפוש" icon="search" onPress={() => void p.searchAddress()} disabled={p.busy || p.address.trim().length < 2} inSheet={inSheet} />
      </View>
      {p.busy ? <ActivityIndicator color={c.secondaryLabel} accessibilityLabel="מחפש" /> : null}
      {p.options.length > 0 && (
        <View style={{ borderRadius: 12, overflow: 'hidden', backgroundColor: c.secondaryBackground, borderWidth: 1, borderColor: c.separator }} accessibilityLabel="כתובות שנמצאו">
          {p.options.map((o, i) => (
            <View key={`${o.location.lat},${o.location.lng},${i}`}>
              {i > 0 ? <Separator inSheet={inSheet} /> : null}
              <Row icon="pin" title={o.label} inSheet={inSheet} onPress={() => p.choose({ lat: o.location.lat, lng: o.location.lng, label: o.label })} />
            </View>
          ))}
        </View>
      )}
      {p.error ? <Notice tone="err">{p.error}</Notice> : null}
    </View>
  );
}
