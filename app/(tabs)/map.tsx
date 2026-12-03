import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Image,
  Animated,
  Easing,
  Keyboard,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Location from 'expo-location';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { CATEGORY_BADGE_STYLE } from '@/constants/badgeConfig';
import { MapPlace } from '@/types/map';
import { searchPlaces, getPlaceDetail, getBookmarks, saveBookmark, deleteBookmarks, PlaceCategoryCode, ApiError } from '@/utils/api';
import { getAccessToken } from '@/utils/authStorage';
import { onTabReset } from '@/utils/tabReset';
import { toMapPlace, toMapPlaceDetail } from '@/utils/placeMappers';
import { isMainAttraction, isBestAttraction } from '@/constants/mainAttractions';
import { getRecentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches } from '@/utils/recentSearches';
import KakaoMap, { KakaoMapHandle } from '@/components/map/KakaoMap';
import MapPlaceSheet, { SHEET_HEIGHT } from '@/components/map/MapPlaceSheet';
import Toast from '@/components/ui/Toast';
import Badge, { BADGE_TONE_COLORS } from '@/components/ui/Badge';
import PlaceThumbnail from '@/components/ui/PlaceThumbnail';
import PlaceBlankIllustration from '@/assets/place/place-blank.svg';
import ChevronRightIcon from '@/assets/icons/chevron-right.svg';
import FilterAllIcon from '@/assets/icons/filter-all.svg';
import FilterTourIcon from '@/assets/icons/filter-tour.svg';
import FilterCafeIcon from '@/assets/icons/filter-cafe.svg';
import FilterFoodIcon from '@/assets/icons/filter-food.svg';
import FilterSavedIcon from '@/assets/icons/tab-save-active.svg';
import MapSearchTourIcon from '@/assets/icons/map-search-tour.svg';
import MapSearchCafeIcon from '@/assets/icons/map-search-cafe.svg';
import MapMyLocationIcon from '@/assets/icons/map-mylocation.svg';
import RecentSearchIcon from '@/assets/icons/schedule-time.svg';
import ToastPlaceSavedIcon from '@/assets/icons/toast/place-saved.svg';

const LOCATION_BTN_BOTTOM = 24;
const MAX_VISIBLE_RECENT_SEARCHES = 6;
const SHEET_GAP = 12;
const LOCATION_BTN_RAISE = SHEET_HEIGHT + SHEET_GAP - LOCATION_BTN_BOTTOM;

const SAVED_FILTER = '내 저장' as const;
type Category = '전체' | '관광지' | '카페' | '식당' | typeof SAVED_FILTER;
type SearchCategory = Exclude<Category, '전체'>;

// 지도 검색 화면 "추천 목적지"에 고정으로 노출할 장소 목록 (기획 지정).
const RECOMMENDED_PLACE_NAMES = ['황남양옥', '범외양간', '황남거북이', '리커피하우스', '키도트', '오버랩'];

const CATEGORIES: { label: Category; Icon: React.FC<{ width?: number; height?: number; color?: string }> }[] = [
  { label: '전체', Icon: FilterAllIcon },
  { label: '관광지', Icon: FilterTourIcon },
  { label: '카페', Icon: FilterCafeIcon },
  { label: '식당', Icon: FilterFoodIcon },
  { label: SAVED_FILTER, Icon: FilterSavedIcon },
];

// 검색화면 카테고리 버튼은 '내 저장'을 맨 앞에 두는 순서로 보여준다.
const SEARCH_CATEGORIES: { label: SearchCategory; Icon: React.FC<{ width?: number; height?: number; color?: string }> }[] = [
  { label: SAVED_FILTER, Icon: FilterSavedIcon },
  { label: '관광지', Icon: MapSearchTourIcon },
  { label: '카페', Icon: MapSearchCafeIcon },
  { label: '식당', Icon: FilterFoodIcon },
];

const CATEGORY_CODE: Record<Exclude<Category, '전체' | typeof SAVED_FILTER>, PlaceCategoryCode> = {
  관광지: 'ATTRACTION',
  카페: 'CAFE',
  식당: 'RESTAURANT',
};

const NEUTRAL_ICON_DARK = '#7C6F63';

const SEARCH_CATEGORY_STYLE: Record<SearchCategory, { iconColor: string }> = {
  [SAVED_FILTER]: { iconColor: Colors.primary },
  관광지: { iconColor: '#6B6260' },
  카페: { iconColor: '#6B6260' },
  식당: { iconColor: NEUTRAL_ICON_DARK },
};

/** 검색화면(추천 목적지/최근 검색/카테고리 목록)에서 공통으로 쓰는 장소 카드. */
function PlaceRow({ place, onPress }: { place: MapPlace; onPress: () => void }) {
  const badgeStyle = CATEGORY_BADGE_STYLE[place.category];
  const CategoryIcon = badgeStyle?.Icon;
  return (
    <TouchableOpacity style={ss.placeCard} activeOpacity={0.85} onPress={onPress}>
      <PlaceThumbnail uri={place.imageUri} style={ss.placeThumb} />
      <View style={ss.placeInfo}>
        <View style={ss.placeBadgeRow}>
          {badgeStyle && (
            <Badge
              label={place.category}
              variant="filled"
              tone={badgeStyle.tone}
              leading={CategoryIcon ? <CategoryIcon width={13} height={13} color={BADGE_TONE_COLORS[badgeStyle.tone].text} /> : undefined}
            />
          )}
        </View>
        <Text style={ss.placeName} numberOfLines={1}>
          {place.name}
        </Text>
      </View>
      <ChevronRightIcon width={8} height={14} color={Colors.textMuted} />
    </TouchableOpacity>
  );
}

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { placeId, openedAt, focusLat, focusLng, focusLabel } = useLocalSearchParams<{
    placeId?: string;
    // 같은 장소를 다시 눌러도 placeId 값은 그대로라 아래 effect가 안 돌기 때문에, 이동할 때마다
    // 바뀌는 값(호출 측에서 Date.now())을 함께 받아 매번 상세 시트를 열도록 한다.
    openedAt?: string;
    focusLat?: string;
    focusLng?: string;
    focusLabel?: string;
  }>();
  const mapRef = useRef<KakaoMapHandle>(null);
  const [selectedCategory, setSelectedCategory] = useState<Category>('전체');
  const [selectedPlace, setSelectedPlace] = useState<MapPlace | null>(null);
  // 저장 탭 등 다른 화면에서 특정 장소(placeId)로 넘어온 경우, 그 장소 핀만 보이고 나머지
  // 카테고리 핀은 숨긴다. 바텀시트를 닫거나 카테고리를 바꾸는 등 사용자가 지도를 다시
  // 탐색하려는 순간 원래대로(카테고리 전체 핀) 복원한다.
  const [soloPlace, setSoloPlace] = useState<MapPlace | null>(null);
  // 단일 장소 보기를 끝내면(시트를 내리면) 마커가 카테고리 전체로 바뀌면서 지도가 리로드되는데,
  // 그때 중심이 기본 좌표로 돌아가버린다. 마지막으로 보던 장소 좌표를 기억해뒀다가 그 자리에
  // 그대로 머문다. 카테고리를 바꾸거나 지도 탭을 다시 누르면 지워서 원래대로 마커 전체에 맞춘다.
  const [mapFocus, setMapFocus] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (soloPlace) setMapFocus({ lat: soloPlace.latitude, lng: soloPlace.longitude });
  }, [soloPlace]);
  const [places, setPlaces] = useState<MapPlace[]>([]);
  const [keyword, setKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<MapPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [toastSubtitle, setToastSubtitle] = useState<string | undefined>(undefined);
  const [likedPlaceIds, setLikedPlaceIds] = useState<string[]>([]);
  const locationBtnY = useRef(new Animated.Value(0)).current;

  // 지도 검색 화면 (전체 화면 오버레이) 관련 상태
  const [searchFocused, setSearchFocused] = useState(false);
  // 검색 오버레이가 떠있는 동안엔 KakaoMap 자체가 안 그려져서(mapRef.current === null),
  // 검색 결과를 누른 시점엔 바로 moveTo를 호출해도 씹힌다. 오버레이를 닫아서 지도가 다시
  // 마운트된 뒤에 옮기도록 좌표를 대기시켜둔다.
  const [pendingMapMove, setPendingMapMove] = useState<{ lat: number; lng: number } | null>(null);
  const [searchCategory, setSearchCategory] = useState<SearchCategory | null>(null);
  const [categoryResults, setCategoryResults] = useState<MapPlace[]>([]);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [recommendedPlaces, setRecommendedPlaces] = useState<MapPlace[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const fetchMyLocation = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setToastMsg('위치 접근 권한이 필요해요');
      setToastSubtitle('설정 > 개인정보 보호에서 허용해주세요');
      return null;
    }
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setMyLocation(loc);
      return loc;
    } catch (e) {
      setToastSubtitle(undefined);
      setToastMsg('현재 위치를 가져오지 못했어요.');
      return null;
    }
  };

  useEffect(() => {
    fetchMyLocation();
  }, []);

  const handleLocationPress = async () => {
    const loc = await fetchMyLocation();
    if (!loc) return;
    mapRef.current?.moveTo(loc.lat, loc.lng);
    mapRef.current?.updateMyLocation(loc.lat, loc.lng);
  };

  const PLACE_CACHE_TTL_MS = 3 * 60 * 1000;
  const placesCacheRef = useRef<Map<string, { places: MapPlace[]; expiresAt: number }>>(new Map());
  const searchCategoryCacheRef = useRef<Map<string, { places: MapPlace[]; expiresAt: number }>>(new Map());
  const mapReadyRef = useRef(false);

  const fetchPlaces = async (category: Category) => {
    const token = await getAccessToken();
    if (!token) return;
    // '전체'와 '내 저장'은 동일한 전체 장소 목록(size: 200)을 조회하므로 캐시 키를 공유한다.
    const cacheKey = `${token}:${category === '전체' || category === SAVED_FILTER ? 'ALL' : category}`;
    const cached = placesCacheRef.current.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      setPlaces(cached.places);
      return;
    }
    try {
      const result = await searchPlaces(
        {
          categories: category === '전체' || category === SAVED_FILTER ? undefined : [CATEGORY_CODE[category]],
          size: 200,
        },
        token
      );
      const mapped = result.places.map(toMapPlace);
      placesCacheRef.current.set(cacheKey, { places: mapped, expiresAt: Date.now() + PLACE_CACHE_TTL_MS });
      setPlaces(mapped);
    } catch (e) {
      const message = e instanceof ApiError ? e.message : '장소 정보를 불러오지 못했어요.';
      setToastSubtitle(undefined);
      setToastMsg(message);
    }
  };

  useEffect(() => {
    fetchPlaces(selectedCategory);
  }, [selectedCategory]);

  const fetchLikedPlaceIds = async () => {
    const token = await getAccessToken();
    if (!token) return;
    try {
      const bookmarks = await getBookmarks(undefined, token);
      setLikedPlaceIds(bookmarks.map((b) => String(b.id)));
    } catch (e) {
      // 저장 목록을 못 불러와도 지도 자체는 그대로 보여준다.
    }
  };

  // 지정된 장소 이름 목록으로 하나씩 검색해서 채운다. 이름 검색이라 유사한 이름이 여러 개
  // 걸릴 수 있어(예: "범외양간"→"범외양간 황리단길본점"), 정확히 일치하는 이름을 우선하고
  // 없으면 이름이 포함된 결과를 쓴다(백엔드 저장명이 "경주 계림"처럼 접두어가 붙기도 함).
  // 이름 검색 특성상 엉뚱한 첫 결과가 나올 수 있어, 포함 관계가 전혀 없으면 아예 건너뛴다.
  const resolvePlacesByName = async (names: string[], token: string): Promise<MapPlace[]> => {
    const results = await Promise.all(
      names.map((name) => searchPlaces({ keyword: name, size: 5 }, token).catch(() => null))
    );
    return results
      .map((result, i) => {
        if (!result || result.places.length === 0) return null;
        const name = names[i];
        const match =
          result.places.find((p) => p.name === name) ?? result.places.find((p) => p.name.includes(name));
        return match ? toMapPlace(match) : null;
      })
      .filter((p): p is MapPlace => p !== null);
  };

  // 지도 검색 화면 "추천 목적지"는 지정된 장소(RECOMMENDED_PLACE_NAMES) 이름으로 채운다.
  const fetchRecommendedPlaces = async () => {
    const token = await getAccessToken();
    if (!token) return;
    try {
      setRecommendedPlaces(await resolvePlacesByName(RECOMMENDED_PLACE_NAMES, token));
    } catch (e) {
      // 추천 목적지 로드 실패는 조용히 무시 — 검색화면 자체는 그대로 쓸 수 있음
    }
  };

  useEffect(() => {
    fetchRecommendedPlaces();
    getRecentSearches().then(setRecentSearches);
  }, []);

  // solo: true면 검색화면에서 장소를 골랐을 때처럼 그 장소 핀만 남기고 나머지 카테고리
  // 핀은 숨긴다(저장 탭에서 넘어올 때의 soloPlace와 동일). 지도 위 마커를 직접 누른
  // 경우(solo 생략)엔 원래대로 카테고리 핀을 전부 보여준 채로 상세만 연다.
  const openPlaceDetail = async (place: MapPlace, options?: { solo?: boolean }) => {
    setSoloPlace(options?.solo ? place : null);
    setSelectedPlace(place);
    const token = await getAccessToken();
    if (!token) return;
    try {
      const detail = await getPlaceDetail(Number(place.id), token);
      setSelectedPlace((prev) => (prev?.id === place.id ? toMapPlaceDetail(detail) : prev));
    } catch (e) {
      const message = e instanceof ApiError ? e.message : '장소 상세 정보를 불러오지 못했어요.';
      setToastSubtitle(undefined);
      setToastMsg(message);
    }
  };

  const handleMarkerPress = (id: string) => {
    const place = places.find((p) => p.id === id) ?? searchResults.find((p) => p.id === id);
    if (place) openPlaceDetail(place);
  };

  // 저장 탭에서 특정 장소를 눌러 넘어온 경우, 그 장소로 이동하고 상세 바텀시트를 연다.
  useEffect(() => {
    if (!placeId) return;
    (async () => {
      const token = await getAccessToken();
      if (!token) return;
      try {
        const detail = await getPlaceDetail(Number(placeId), token);
        const place = toMapPlaceDetail(detail);
        setSelectedPlace(place);
        setSoloPlace(place);
        if (mapReadyRef.current) {
          mapRef.current?.moveTo(place.latitude, place.longitude);
        } else {
          setPendingMapMove({ lat: place.latitude, lng: place.longitude });
        }
      } catch (e) {
        const message = e instanceof ApiError ? e.message : '장소 정보를 불러오지 못했어요.';
        setToastSubtitle(undefined);
        setToastMsg(message);
      }
    })();
  }, [placeId, openedAt]);

  // 특정 장소가 아니라 좌표(예: 황리단길처럼 단일 장소가 아닌 지역)로 넘어온 경우,
  // 상세 바텀시트 없이 지도만 그 위치로 이동한다.
  useEffect(() => {
    if (!focusLat || !focusLng) return;
    const lat = Number(focusLat);
    const lng = Number(focusLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (mapReadyRef.current) {
      mapRef.current?.moveTo(lat, lng);
    } else {
      setPendingMapMove({ lat, lng });
    }
    if (focusLabel) {
      setToastSubtitle(undefined);
      setToastMsg(`${focusLabel} 근처로 이동했어요.`);
    }
  }, [focusLat, focusLng, focusLabel]);

  // KakaoMap WebView 초기화가 끝나기 전에 들어온 이동 요청은 onMapReady에서 처리한다.
  // 이미 준비된 상태라면 검색 오버레이를 닫아도 WebView를 재로딩하지 않고 즉시 moveTo를 호출한다.
  const handleMapReady = () => {
    mapReadyRef.current = true;
    if (pendingMapMove) {
      mapRef.current?.moveTo(pendingMapMove.lat, pendingMapMove.lng);
      setPendingMapMove(null);
    }
  };

  const searchSeqRef = useRef(0);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      searchSeqRef.current += 1;
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
    };
  }, []);

  const performSearch = async (kw: string) => {
    const seq = ++searchSeqRef.current;
    const token = await getAccessToken();
    if (!token || seq !== searchSeqRef.current) return;
    setSearching(true);
    try {
      const categories =
        searchCategory && searchCategory !== SAVED_FILTER ? [CATEGORY_CODE[searchCategory]] : undefined;
      const result = await searchPlaces({ keyword: kw, categories, size: 30 }, token);
      if (seq !== searchSeqRef.current) return;
      setSearchResults(result.places.map(toMapPlace));
    } catch (e) {
      if (seq !== searchSeqRef.current) return;
      const message = e instanceof ApiError ? e.message : '검색에 실패했어요.';
      setToastSubtitle(undefined);
      setToastMsg(message);
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  };

  // 타이핑할 때마다 자동으로 검색 (300ms 디바운스). '내 저장' 카테고리를 보고 있을 땐
  // 이미 불러온 저장 목록(categoryResults)을 이름으로 걸러서 보여준다 (별도 API 없음).
  useEffect(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    const trimmed = keyword.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearching(false);
      return;
    }
    if (searchCategory === SAVED_FILTER) {
      searchSeqRef.current += 1;
      setSearching(false);
      setSearchResults(categoryResults.filter((p) => p.name.includes(trimmed)));
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      searchDebounceRef.current = null;
      performSearch(trimmed);
    }, 300);
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
    };
  }, [keyword, searchCategory, categoryResults]);

  const handleSearchSubmit = () => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (searchCategory === SAVED_FILTER) {
      searchSeqRef.current += 1;
      setSearching(false);
      setSearchResults(categoryResults.filter((p) => p.name.includes(trimmed)));
    } else {
      performSearch(trimmed);
    }
    addRecentSearch(trimmed).then(setRecentSearches);
  };

  const handleClearSearch = () => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    searchSeqRef.current += 1;
    setSearching(false);
    setKeyword('');
    setSearchResults([]);
  };

  const handleSearchResultPress = (place: MapPlace) => {
    addRecentSearch(place.name).then(setRecentSearches);
    setSearchFocused(false);
    setSearchCategory(null);
    setKeyword('');
    setSearchResults([]);
    Keyboard.dismiss();
    if (mapReadyRef.current) {
      mapRef.current?.moveTo(place.latitude, place.longitude);
    } else {
      setPendingMapMove({ lat: place.latitude, lng: place.longitude });
    }
    openPlaceDetail(place, { solo: true });
  };

  const fetchCategoryResults = async (category: SearchCategory) => {
    const token = await getAccessToken();
    if (!token) {
      setCategoryResults([]);
      return;
    }
    if (category !== SAVED_FILTER) {
      const cacheKey = `${token}:${category}`;
      const cached = searchCategoryCacheRef.current.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        setCategoryResults(cached.places);
        setCategoryLoading(false);
        return;
      }
    }
    setCategoryLoading(true);
    try {
      if (category === SAVED_FILTER) {
        const bookmarks = await getBookmarks(undefined, token);
        setCategoryResults(bookmarks.map(toMapPlace));
      } else {
        const result = await searchPlaces({ categories: [CATEGORY_CODE[category]], size: 50 }, token);
        let places = result.places.map(toMapPlace);
        if (category === '관광지') {
          // 홈 "관광지 살펴보기"와 동일한 장소 목록·순서로 맞춘다 (BEST 장소를 맨 위로).
          places = places.filter((p) => isMainAttraction(p.name));
          places.sort((a, b) => Number(isBestAttraction(b.name)) - Number(isBestAttraction(a.name)));
        }
        searchCategoryCacheRef.current.set(`${token}:${category}`, {
          places,
          expiresAt: Date.now() + PLACE_CACHE_TTL_MS,
        });
        setCategoryResults(places);
      }
    } catch (e) {
      const message = e instanceof ApiError ? e.message : '장소 목록을 불러오지 못했어요.';
      setToastSubtitle(undefined);
      setToastMsg(message);
      setCategoryResults([]);
    } finally {
      setCategoryLoading(false);
    }
  };

  // 저장 화면(save.tsx)에서 삭제하고 돌아와도 하트 표시(likedPlaceIds)와 "내 저장" 탭 목록이
  // 화면을 나가기 전 상태 그대로 남아있어 반영이 안 된다. 화면에 포커스될 때마다 다시 불러온다.
  useFocusEffect(
    useCallback(() => {
      fetchLikedPlaceIds();
      if (searchCategory === SAVED_FILTER) {
        fetchCategoryResults(SAVED_FILTER);
      }
    }, [searchCategory])
  );

  const handleSelectSearchCategory = (category: SearchCategory) => {
    setSearchCategory(category);
    setKeyword('');
    setSearchResults([]);
    fetchCategoryResults(category);
  };

  const handleRecentSearchPress = (term: string) => {
    setSearchCategory(null);
    setKeyword(term);
  };

  const handleRemoveRecentSearch = async (term: string) => {
    const next = await removeRecentSearch(term);
    setRecentSearches(next);
  };

  const handleClearAllRecent = async () => {
    await clearRecentSearches();
    setRecentSearches([]);
  };

  const exitSearchMode = () => {
    setSearchFocused(false);
    setSearchCategory(null);
    setKeyword('');
    setSearchResults([]);
    Keyboard.dismiss();
  };

  const handleGoReportPlace = () => {
    exitSearchMode();
    router.push({ pathname: '/(tabs)/mypage', params: { openReportPlace: '1' } });
  };

  const handleToggleLike = async (place: MapPlace, liked: boolean) => {
    const token = await getAccessToken();
    if (!token) return;
    try {
      setToastSubtitle(undefined);
      if (liked) {
        await saveBookmark(Number(place.id), token);
        setLikedPlaceIds((prev) => (prev.includes(place.id) ? prev : [...prev, place.id]));
        setToastMsg('장소가 저장됐어요!');
      } else {
        await deleteBookmarks([Number(place.id)], token);
        setLikedPlaceIds((prev) => prev.filter((id) => id !== place.id));
        setToastMsg('저장을 취소했어요.');
      }
    } catch (e) {
      const message = e instanceof ApiError ? e.message : '요청에 실패했어요. 잠시 후 다시 시도해주세요.';
      setToastSubtitle(undefined);
      setToastMsg(message);
    }
  };

  const handleMapPress = () => {
    setSelectedPlace(null);
    setSoloPlace(null);
  };

  // 지도 탭 아이콘을 다시 누르면 첫 화면(장소 상세/검색 닫힌 상태)으로 되돌아간다.
  useEffect(
    () =>
      onTabReset('map', () => {
        setSelectedPlace(null);
        setSoloPlace(null);
        setMapFocus(null);
        exitSearchMode();
      }),
    []
  );

  // 내 위치 버튼을 바텀시트가 뜨고 닫히는 것과 같은 타이밍으로 함께 움직임
  useEffect(() => {
    Animated.timing(locationBtnY, {
      toValue: selectedPlace ? -LOCATION_BTN_RAISE : 0,
      duration: selectedPlace ? 260 : 220,
      easing: selectedPlace ? Easing.out(Easing.cubic) : Easing.linear,
      useNativeDriver: true,
    }).start();
  }, [selectedPlace]);

  const visiblePlaces = soloPlace
    ? [soloPlace]
    : selectedCategory === SAVED_FILTER
      ? places.filter((p) => likedPlaceIds.includes(p.id))
      : places;

  const showKeywordResults = keyword.trim().length > 0;

  return (
    <View style={styles.container}>
      {/* 카카오맵 (검색 오버레이를 열어도 마운트를 유지해 닫을 때 WebView 재로딩 지연을 없앤다) */}
      <KakaoMap
        ref={mapRef}
        latitude={soloPlace?.latitude ?? mapFocus?.lat}
        longitude={soloPlace?.longitude ?? mapFocus?.lng}
        markers={visiblePlaces}
        fitToMarkers={!soloPlace && !mapFocus}
        likedPlaceIds={likedPlaceIds}
        currentLocation={myLocation}
        onMarkerPress={handleMarkerPress}
        onMapPress={handleMapPress}
        onMapReady={handleMapReady}
      />

      {/* 상단 오버레이 */}
      <View style={[styles.overlay, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.searchBar} activeOpacity={0.85} onPress={() => setSearchFocused(true)}>
          <Image source={require('@/assets/icons/search.png')} style={styles.searchIcon} resizeMode="contain" />
          <Text style={[styles.searchInput, styles.searchInputPlaceholder]} numberOfLines={1}>
            어디로 떠날까요?
          </Text>
        </TouchableOpacity>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipsScroll}
          contentContainerStyle={styles.chips}
        >
          {CATEGORIES.map(({ label, Icon }) => {
            const active = selectedCategory === label;
            return (
              <TouchableOpacity
                key={label}
                onPress={() => {
                  setSelectedCategory(label);
                  setSoloPlace(null);
                  setMapFocus(null);
                }}
                style={[styles.chip, active ? styles.chipActive : styles.chipInactive]}
                activeOpacity={0.8}
              >
                <Icon width={14} height={14} color={active ? Colors.white : '#6B6260'} />
                <Text style={[styles.chipLabel, active ? styles.chipLabelActive : styles.chipLabelInactive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* 바텀시트 */}
      <MapPlaceSheet
        place={selectedPlace}
        liked={selectedPlace ? likedPlaceIds.includes(selectedPlace.id) : false}
        onClose={handleMapPress}
        onToggleLike={handleToggleLike}
      />

      {/* 줌 버튼 — 테스트용, 개발 빌드에서만 표시. 바텀시트가 닫혀있을 때만 표시 */}
      {__DEV__ && !selectedPlace && (
        <View style={styles.zoomContainer}>
          <TouchableOpacity
            style={styles.zoomBtn}
            activeOpacity={0.7}
            onPress={() => mapRef.current?.zoomIn()}
          >
            <Text style={styles.zoomBtnText}>+</Text>
          </TouchableOpacity>
          <View style={styles.zoomDivider} />
          <TouchableOpacity
            style={styles.zoomBtn}
            activeOpacity={0.7}
            onPress={() => mapRef.current?.zoomOut()}
          >
            <Text style={styles.zoomBtnText}>−</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 내 위치 버튼 — 바텀시트가 뜨면 같이 위로 올라감 */}
      <Animated.View
        style={[
          styles.mapBtn,
          styles.locationBtn,
          { bottom: LOCATION_BTN_BOTTOM, transform: [{ translateY: locationBtnY }] },
        ]}
      >
        <TouchableOpacity
          style={styles.locationBtnTouchable}
          activeOpacity={0.8}
          onPress={handleLocationPress}
        >
          <MapMyLocationIcon width={22} height={22} color="#A89E9C" />
        </TouchableOpacity>
      </Animated.View>

      {/* 지도 검색 화면 (전체 화면 오버레이 — 지도 위에 덮어 WebView 재로딩 방지) */}
      {searchFocused && (
        <View style={[StyleSheet.absoluteFill, ss.container, { paddingTop: insets.top + 12, zIndex: 50, elevation: 50 }]}>
          <View style={ss.searchBarRow}>
            <View style={[styles.searchBar, ss.searchBarFlex]}>
              <Image source={require('@/assets/icons/search.png')} style={styles.searchIcon} resizeMode="contain" />
              <TextInput
                style={styles.searchInput}
                placeholder="어디로 떠날까요?"
                placeholderTextColor={Colors.textMuted}
                returnKeyType="search"
                autoFocus
                value={keyword}
                onChangeText={setKeyword}
                onSubmitEditing={handleSearchSubmit}
              />
              {keyword.length > 0 && (
                <TouchableOpacity onPress={handleClearSearch} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.searchClear}>×</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity onPress={exitSearchMode} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={ss.cancelText}>취소</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={ss.scrollContent}
          >
            {showKeywordResults ? (
              searching ? (
                <Text style={ss.emptyText}>검색 중...</Text>
              ) : searchResults.length === 0 ? (
                <View style={ss.emptyState}>
                  <PlaceBlankIllustration width={140} height={116} />
                  <Text style={ss.emptyText}>검색 결과가 없어요.</Text>
                </View>
              ) : (
                searchResults.map((place) => (
                  <PlaceRow key={place.id} place={place} onPress={() => handleSearchResultPress(place)} />
                ))
              )
            ) : searchCategory ? (
              <>
                <TouchableOpacity
                  style={ss.backRow}
                  activeOpacity={0.7}
                  onPress={() => setSearchCategory(null)}
                >
                  <Text style={ss.backArrow}>←</Text>
                  <Text style={ss.sectionTitle}>{searchCategory}</Text>
                </TouchableOpacity>
                {categoryLoading ? (
                  <Text style={ss.emptyText}>불러오는 중...</Text>
                ) : categoryResults.length === 0 ? (
                  <Text style={ss.emptyText}>
                    {searchCategory === SAVED_FILTER ? '저장한 장소가 없어요.' : '표시할 장소가 없어요.'}
                  </Text>
                ) : (
                  categoryResults.map((place) => (
                    <PlaceRow key={place.id} place={place} onPress={() => handleSearchResultPress(place)} />
                  ))
                )}
              </>
            ) : (
              <>
                <View style={ss.categoryGrid}>
                  {SEARCH_CATEGORIES.map(({ label, Icon }) => {
                    const style = SEARCH_CATEGORY_STYLE[label];
                    return (
                      <TouchableOpacity
                        key={label}
                        style={ss.categoryBtn}
                        activeOpacity={0.8}
                        onPress={() => handleSelectSearchCategory(label)}
                      >
                        <View style={ss.categoryIconBox}>
                          <Icon width={28} height={28} color={style.iconColor} />
                        </View>
                        <Text style={ss.categoryBtnLabel}>{label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={ss.sectionHeaderRow}>
                  <Text style={ss.sectionTitle}>최근 검색</Text>
                  {recentSearches.length > 0 && (
                    <TouchableOpacity onPress={handleClearAllRecent} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Text style={ss.clearAllText}>전체 삭제</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {recentSearches.length === 0 ? (
                  <Text style={ss.emptyText}>최근 검색 내역이 없어요.</Text>
                ) : (
                  <View style={ss.recentGrid}>
                    {recentSearches.slice(0, MAX_VISIBLE_RECENT_SEARCHES).map((term) => (
                      <View key={term} style={ss.recentChip}>
                        <TouchableOpacity
                          style={ss.recentChipMain}
                          activeOpacity={0.7}
                          onPress={() => handleRecentSearchPress(term)}
                        >
                          <RecentSearchIcon width={14} height={14} color={Colors.textMuted} />
                          <Text style={ss.recentChipText} numberOfLines={1}>
                            {term}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleRemoveRecentSearch(term)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text style={ss.recentChipRemove}>×</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}

                <View style={ss.divider} />

                <Text style={ss.sectionTitle}>추천 목적지</Text>
                <View style={{ marginTop: 14 }}>
                  {recommendedPlaces.map((place) => (
                    <PlaceRow key={place.id} place={place} onPress={() => handleSearchResultPress(place)} />
                  ))}
                </View>
              </>
            )}
          </ScrollView>

          {showKeywordResults && !searching && searchResults.length === 0 && (
            <TouchableOpacity style={ss.reportFooter} activeOpacity={0.7} onPress={handleGoReportPlace}>
              <Text style={ss.reportFooterText}>찾으시는 장소가 없나요?</Text>
              <View style={ss.reportFooterRow}>
                <Text style={ss.reportFooterTextBold}>장소 제보하러 가기</Text>
                <ChevronRightIcon width={5} height={9} color={Colors.textBody2} />
              </View>
            </TouchableOpacity>
          )}
        </View>
      )}

      <Toast
        message={toastMsg}
        subtitle={toastSubtitle}
        onHide={() => {
          setToastMsg(null);
          setToastSubtitle(undefined);
        }}
        onPress={toastMsg?.startsWith('위치 접근 권한') ? () => Linking.openSettings() : undefined}
        bottom={20}
        icon={toastMsg === '장소가 저장됐어요!' ? <ToastPlaceSavedIcon width={22} height={19} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.xl,
    gap: 10,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: Radius.lg,
    paddingHorizontal: 16,
    height: 46,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  searchIcon: {
    width: 18,
    height: 18,
    tintColor: '#A89E9C',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textBody1,
    padding: 0,
  },
  searchInputPlaceholder: {
    color: Colors.textMuted,
  },
  searchClear: {
    fontSize: 18,
    color: Colors.textMuted,
    paddingHorizontal: 2,
  },
  // 가로 ScrollView는 기본적으로 세로 방향을 칩 높이에 딱 맞게 잘라버려서 칩 그림자의
  // 아래쪽이 잘려 보인다. contentContainerStyle에 여유 패딩을 주고, 그만큼을 ScrollView
  // 자체의 음수 마진으로 상쇄해서 레이아웃은 그대로 두고 그림자만 잘리지 않게 한다.
  chipsScroll: {
    marginVertical: -10,
  },
  chips: {
    gap: 8,
    paddingRight: Spacing.xl,
    paddingVertical: 10,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.full,
    gap: 5,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  chipActive: {
    backgroundColor: Colors.coral,
  },
  chipInactive: {
    backgroundColor: '#F4F0E8',
  },
  chipLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  chipLabelActive: {
    color: Colors.white,
  },
  chipLabelInactive: {
    color: '#6B6260',
  },
  // 줌 버튼 — 직사각형 컨테이너
  zoomContainer: {
    position: 'absolute',
    left: Spacing.xl,
    bottom: 24,
    width: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 251, 246, 0.82)',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  zoomBtn: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomDivider: {
    height: 1,
    backgroundColor: 'rgba(58, 51, 48, 0.12)',
    marginHorizontal: 8,
  },
  zoomBtnText: {
    fontSize: 22,
    lineHeight: 26,
    color: Colors.textBody1,
    fontWeight: '300',
  },
  // 공통 맵 버튼 (내 위치)
  mapBtn: {
    width: 46,
    height: 46,
    borderRadius: Radius.full,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  // 내 위치 버튼
  locationBtn: {
    position: 'absolute',
    right: Spacing.xl,
  },
  locationBtnTouchable: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// ─── 지도 검색 화면 스타일 (ss) ─────────────────────────────────────────────────
const ss = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: Spacing.xl,
    paddingBottom: 14,
  },
  searchBarFlex: { flex: 1 },
  cancelText: { fontSize: 14, fontWeight: '500', color: Colors.textBody2 },
  scrollContent: { flexGrow: 1, paddingHorizontal: Spacing.xl, paddingBottom: 40 },
  categoryGrid: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 20,
    marginTop: 4,
    marginBottom: 28,
  },
  categoryBtn: { alignItems: 'center', gap: 8 },
  categoryIconBox: {
    width: 68,
    height: 68,
    borderRadius: Radius.lg,
    backgroundColor: Colors.bgWarm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryBtnLabel: { fontSize: 13, fontWeight: '400', color: Colors.textBody2 },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sectionTitle: { fontSize: 16, fontWeight: '500', color: Colors.textBody1 },
  clearAllText: { fontSize: 13, color: Colors.textMuted },
  emptyText: {
    fontSize: 13,
    color: Colors.textMuted,
    paddingVertical: Spacing.lg,
    textAlign: 'center',
  },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  reportFooter: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 16,
  },
  reportFooterText: { fontSize: 13, color: Colors.textBody2 },
  reportFooterRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reportFooterTextBold: { fontSize: 13, fontWeight: '700', color: Colors.textBody2 },
  recentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginBottom: 24,
  },
  recentChip: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  recentChipMain: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  recentChipText: { fontSize: 13, color: Colors.textBody1, flexShrink: 1 },
  recentChipRemove: { fontSize: 16, color: Colors.textMuted, paddingLeft: 6 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: Colors.border, marginBottom: 20 },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  backArrow: { fontSize: 18, color: Colors.textBody1 },
  placeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.background,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 10,
    marginBottom: 12,
  },
  placeThumb: { width: 56, height: 56, borderRadius: Radius.sm },
  placeInfo: { flex: 1, gap: 6 },
  placeBadgeRow: { flexDirection: 'row', gap: 6 },
  placeName: { fontSize: 14, fontWeight: '600', color: Colors.textBody1 },
});
