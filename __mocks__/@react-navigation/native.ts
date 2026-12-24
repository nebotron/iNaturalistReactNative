// 20240806 amanda - best practice for react navigation
// is actually not to mock navigation at all. I removed
// useFocusEffect so we can test how that actually works in
// components; it requires using the wrapInNavigationContainer
// helper around components with useFocusEffect
// https://reactnavigation.org/docs/testing/#best-practices

const { useContext } = jest.requireActual( "react" );

const actualNav = jest.requireActual( "@react-navigation/native" );

const useRoute = jest.fn( ( ) => ( { params: {} } ) );

const useNavigation = ( ) => ( {
  addListener: jest.fn( ),
  canGoBack: jest.fn( ( ) => true ),
  goBack: jest.fn( ),
  setOptions: jest.fn( ),
  setParams: jest.fn( ),
} );

// Components that only check focus to save work (e.g. maps) can render outside
// a navigator in unit tests, where they count as focused
const useIsFocused = ( ) => {
  const navigation = useContext( actualNav.NavigationContext );
  return navigation
    ? actualNav.useIsFocused( )
    : true;
};

module.exports = {
  ...actualNav,
  useIsFocused,
  useNavigation,
  useRoute,
};
