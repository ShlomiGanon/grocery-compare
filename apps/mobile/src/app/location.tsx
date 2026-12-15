import { View } from 'react-native';
import { router } from 'expo-router';
import { placeName, sameLocation } from '@grocery/client';
import { useAppState } from '../state/app-state';
import { LocationChooser } from '../features/location-chooser';
import { SheetHeader } from '../features/sheet-header';
import { RADIUS, stepRadius } from '../logic/preferences';
import { CardBody, Row, Screen, Section, Separator, Stepper, Txt, styles } from '../ui/components';

/** the location sheet: device location or an address, the recent places, and the search radius */
export default function LocationSheet() {
  const { location, recentLocations, radiusKm, setLocation, update } = useAppState();
  const close = () => router.back();
  return (
    <View style={{ flex: 1 }}>
      <SheetHeader title="מיקום" />
      <Screen inSheet>
        <Section inSheet title="איפה אתם?" footer={location ? `מיקום נבחר: ${location.label}` : undefined}>
          <CardBody>
            <LocationChooser inSheet onChosen={close} addressPlaceholder="או הזינו כתובת / עיר" />
          </CardBody>
        </Section>

        {recentLocations.length > 0 ? (
          <Section inSheet title="מיקומים אחרונים">
            {recentLocations.map((l, i) => {
              const current = !!location && sameLocation(l, location);
              return (
                <View key={`${l.lat},${l.lng}`}>
                  {i > 0 ? <Separator inSheet /> : null}
                  <Row
                    inSheet
                    icon="history"
                    title={placeName(l)}
                    subtitle={l.area && l.label !== l.area ? l.label : undefined}
                    checked={current}
                    onPress={() => {
                      if (!current) setLocation(l);
                      close();
                    }}
                  />
                </View>
              );
            })}
          </Section>
        ) : null}

        <Section inSheet title="טווח חיפוש">
          <View style={styles.row}>
            <Txt style={styles.grow}>עד {radiusKm} ק״מ מהמיקום</Txt>
            <Stepper inSheet label="טווח חיפוש" valueText={`${radiusKm} ק״מ`} onStep={(d) => update({ radiusKm: stepRadius(radiusKm, d) })} canDecrease={radiusKm > RADIUS.min} canIncrease={radiusKm < RADIUS.max} />
          </View>
        </Section>
      </Screen>
    </View>
  );
}
