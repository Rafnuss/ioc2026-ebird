import unittest

from pipeline.participants import match, tokens

PROGRAMME = [
    ("Michael J. Andersen", "author"), ("Alexandru Pintilioaie", "presenter"),
    ("Brayan Alejandro Castañeda Palomo", "author"), ("Sue Anne Zollinger", "presenter"),
    ("Braulio Ruiz-Hernández", "presenter"), ("Harikrishnan Cherayi Padinjakkara", "presenter"),
    ("José Antonio Donázar", "author"), ("Raphaël Nussbaumer", "presenter"),
    ("Daniel Alexander Carrillo-Martinez", "presenter"),
]


class TestMatch(unittest.TestCase):
    def setUp(self):
        self.ebird = ["Mike Andersen", "PINTILIOAIE ALEXANDRU", "Alejandro Castañeda Palomo",
                      "s.a. zollinger", "Braulio Ruiz", "Harikrishnan C P", "Jose Antonio Requejo",
                      "Raphael Nussbaumer", "Daniel Alexander C. M. (Alex Pyrocephalus)", "Mike Smith"]
        self.m = match(self.ebird, PROGRAMME)

    def test_variants(self):
        for name in ["Mike Andersen", "PINTILIOAIE ALEXANDRU", "Alejandro Castañeda Palomo",
                     "s.a. zollinger", "Braulio Ruiz", "Harikrishnan C P", "Raphael Nussbaumer",
                     "Daniel Alexander C. M. (Alex Pyrocephalus)"]:
            self.assertIn(name, self.m, name)

    def test_initials_win_over_a_looser_hit(self):
        # "Alexander Martínez" matches by second given name; the initials match must still count
        m = match(["Daniel Alexander C. M. (Alex Pyrocephalus)", "Alexander Martínez"],
                  [("Daniel Alexander Carrillo-Martinez", "presenter")])
        self.assertIn("Daniel Alexander C. M. (Alex Pyrocephalus)", m)

    def test_no_false_match(self):
        self.assertNotIn("Jose Antonio Requejo", self.m)   # first names alone are not enough
        self.assertNotIn("Mike Smith", self.m)

    def test_tokens(self):
        self.assertEqual(tokens("Raphaël Nussbaumer-Ruiz (Raph)"), ["raphael", "nussbaumer", "ruiz"])


if __name__ == "__main__":
    unittest.main()
