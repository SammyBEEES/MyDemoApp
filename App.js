import { useMemo } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import {
  NavigationContainer,
  DefaultTheme as NavDefaultTheme,
  DarkTheme as NavDarkTheme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import BoxesScreen from './screens/BoxesScreen';
import BoxItemsScreen from './screens/BoxItemsScreen';
import AddItemScreen from './screens/AddItemScreen';
import ItemDetailScreen from './screens/ItemDetailScreen';
import CompletedOrdersScreen from './screens/CompletedOrdersScreen';
import PurchasesScreen from './screens/PurchasesScreen';
import PurchaseDetailScreen from './screens/PurchaseDetailScreen';
import PendingUploadsScreen from './screens/PendingUploadsScreen';
import LinkEbayScreen from './screens/LinkEbayScreen';
import SettingsScreen from './screens/SettingsScreen';
import SearchScreen from './screens/SearchScreen';
import ReportsScreen from './screens/ReportsScreen';
import ListEbayScreen from './screens/ListEbayScreen';
import MarketplaceScreen from './screens/MarketplaceScreen';
import MarketplaceExportScreen from './screens/MarketplaceExportScreen';
import RecordSaleScreen from './screens/RecordSaleScreen';
import EditItemScreen from './screens/EditItemScreen';
import FacebookReviewScreen from './screens/FacebookReviewScreen';
import ServerSetupScreen from './screens/ServerSetupScreen';
import { ServerProvider, useServer } from './contexts/ServerContext';
import { ThemeProvider, useTheme } from './theme/ThemeProvider';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const TAB_LABELS = {
  Boxes: 'Boxes',
  Purchases: 'Buy',
  CompletedOrders: 'Sales',
  Facebook: 'Inbox',
  Reports: 'Reports',
  Settings: 'Settings',
};

const TAB_ICONS = {
  Purchases: '$',
  Boxes: '□',
  CompletedOrders: '↑',
  Facebook: '✉',
  Reports: '∑',
  Settings: '≡',
};

function MainTabs() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
        headerTitleStyle: { color: colors.text },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          height: 64 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom + 4,
        },
        tabBarIconStyle: { marginBottom: 2 },
        tabBarItemStyle: { paddingVertical: 2 },
        tabBarLabel: ({ color }) => (
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{ fontSize: 11, fontWeight: '600', color }}
          >
            {TAB_LABELS[route.name]}
          </Text>
        ),
        tabBarIcon: ({ color }) => (
          <Text allowFontScaling={false} style={{ fontSize: 26, fontWeight: '700', color }}>
            {TAB_ICONS[route.name]}
          </Text>
        ),
      })}
    >
      <Tab.Screen
        name="Boxes"
        component={BoxesScreen}
        options={({ navigation }) => ({
          title: 'My Boxes',
          tabBarLabel: 'Boxes',
          headerRight: () => (
            <TouchableOpacity
              onPress={() => navigation.navigate('Search')}
              hitSlop={10}
              style={{ marginRight: 14 }}
            >
              <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600' }}>Search</Text>
            </TouchableOpacity>
          ),
        })}
      />
      <Tab.Screen
        name="Purchases"
        component={PurchasesScreen}
        options={{ title: 'Purchases', tabBarLabel: 'Buy' }}
      />
      <Tab.Screen
        name="CompletedOrders"
        component={CompletedOrdersScreen}
        options={{ title: 'eBay Sales', tabBarLabel: 'Sales' }}
      />
      <Tab.Screen
        name="Facebook"
        component={FacebookReviewScreen}
        options={{ title: 'Facebook messages', tabBarLabel: 'Inbox' }}
      />
      <Tab.Screen
        name="Reports"
        component={ReportsScreen}
        options={{ title: 'Reports', tabBarLabel: 'Reports' }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ title: 'Settings', tabBarLabel: 'Settings' }}
      />
    </Tab.Navigator>
  );
}

function AppNavigator() {
  const { colors, isDark } = useTheme();

  const navTheme = useMemo(() => {
    const base = isDark ? NavDarkTheme : NavDefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.background,
        card: colors.card,
        text: colors.text,
        border: colors.border,
        notification: colors.primary,
      },
    };
  }, [colors, isDark]);

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.text,
          headerTitleStyle: { color: colors.text },
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="Tabs" component={MainTabs} options={{ headerShown: false }} />
        <Stack.Screen name="BoxItems" component={BoxItemsScreen} options={{ title: 'Box Items' }} />
        <Stack.Screen
          name="AddItem"
          component={AddItemScreen}
          options={({ navigation }) => ({
            title: 'Add Item',
            headerRight: () => (
              <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} style={{ paddingHorizontal: 6 }}>
                <Text style={{ color: '#888', fontSize: 24, fontWeight: '600' }}>✕</Text>
              </TouchableOpacity>
            ),
          })}
        />
        <Stack.Screen
          name="PurchaseDetail"
          component={PurchaseDetailScreen}
          options={{ title: 'Purchase' }}
        />
        <Stack.Screen
          name="PendingUploads"
          component={PendingUploadsScreen}
          options={{ title: 'Pending Uploads' }}
        />
        <Stack.Screen name="ItemDetail" component={ItemDetailScreen} options={{ title: 'Item Details' }} />
        <Stack.Screen name="LinkEbay" component={LinkEbayScreen} options={{ title: 'Link to eBay' }} />
        <Stack.Screen name="Search" component={SearchScreen} options={{ title: 'Search Inventory' }} />
        <Stack.Screen name="ListEbay" component={ListEbayScreen} options={{ title: 'List on eBay' }} />
        <Stack.Screen name="Marketplace" component={MarketplaceScreen} options={{ title: 'Marketplace post' }} />
        <Stack.Screen
          name="MarketplaceExport"
          component={MarketplaceExportScreen}
          options={{ title: 'Facebook bulk upload' }}
        />
        <Stack.Screen name="RecordSale" component={RecordSaleScreen} options={{ title: 'Record a sale' }} />
        <Stack.Screen name="EditItem" component={EditItemScreen} options={{ title: 'Edit item' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

function AppContent() {
  const { colors, isDark } = useTheme();
  const { configured, loading } = useServer();

  if (loading) {
    return (
      <Text
        style={{
          flex: 1,
          backgroundColor: colors.background,
          color: colors.muted,
          textAlign: 'center',
          marginTop: 80,
        }}
      >
        Loading...
      </Text>
    );
  }

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {configured ? <AppNavigator /> : <ServerSetupScreen />}
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ServerProvider>
          <AppContent />
        </ServerProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
