import unittest
from idea_directory import category, walkable, minutes, duplicate, walking_distances


class DirectoryTest(unittest.TestCase):
    def test_classes(self):
        self.assertEqual(category({'amenity': 'pub'}), 'drinks')
        self.assertEqual(category({'amenity': 'restaurant'}), 'food')
        self.assertEqual(category({'tourism': 'museum'}), 'activity')
        self.assertIsNone(category({'amenity': 'school'}))
        self.assertIsNone(category({'amenity': 'restaurant', 'access': 'private'}))

    def test_walk(self):
        self.assertTrue(walkable({'highway': 'footway'}))
        for tags in [{'highway': 'motorway'}, {'highway': 'primary', 'foot': 'no'},
                     {'highway': 'path', 'access': 'private'}, {'highway': 'construction'}]:
            self.assertFalse(walkable(tags))
        # A canal separates the station and cafe. Only the bridge connects them.
        graph = {1: {2: 1100}, 2: {1: 1100, 3: 50}, 3: {2: 50, 4: 1100}, 4: {3: 1100}, 5: {}}
        dist = walking_distances(graph, 1)
        self.assertEqual(minutes(dist[4]), 29)
        self.assertNotIn(5, dist)
        self.assertEqual(minutes(2400), 30)
        self.assertIsNone(minutes(2401))

    def test_duplicates(self):
        self.assertTrue(duplicate('GIORDANOS', 'Giordano’s', 60))
        self.assertTrue(duplicate('Orange & Brew', 'Orange and Brew', 5))
        self.assertTrue(duplicate('La Grange Theatre', 'La Grange Theater', 26))
        self.assertFalse(duplicate('Starbucks', 'Starbucks', 350))
        self.assertFalse(duplicate('Taco Bell', 'Taco House', 5))

    def test_limit_starts_above_100_and_counts_existing_rated_picks(self):
        from idea_directory import shortlist
        food = [dict(id=str(i), type='food', title=str(i), rating=None) for i in range(100)]
        # A farther rated place belongs ahead of even a very close unrated one.
        food[99]['rating'] = 4.1
        walks = {v['id']: 1 + int(v['id']) // 4 for v in food}
        self.assertEqual(len(shortlist(food, walks)), 100)
        bar = dict(id='bar', type='drinks', title='Bar', rating=None)
        walks['bar'] = 1
        limited = shortlist(food + [bar], walks)
        self.assertEqual(len(limited), 34)
        self.assertIn('bar', limited)
        self.assertIn('99', limited)
        self.assertIn('0', limited)
        self.assertNotIn('32', limited)
        for i in range(40):
            food[i]['rating'] = 4.8
        limited = shortlist(food + [bar], walks)
        self.assertNotIn('99', limited)
        self.assertIn('0', limited)
        self.assertNotIn('39', limited)
