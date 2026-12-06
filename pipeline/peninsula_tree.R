# Phylogeny of every species on the Yucatán Peninsula list plus every species seen, from
# the AvesData tree (McTavish et al. 2025) through the clootl R package. Run once, or when
# a species new to the list turns up (vagrants are not on the eBird region lists); the
# export step prunes it to the species seen.
#
#   { sqlite3 data/ioc2026.sqlite "SELECT DISTINCT r.species_code FROM region_species r
#       JOIN taxonomy t ON t.species_code = r.species_code AND t.category = 'species'
#       WHERE r.region IN ('MX-YUC','MX-ROO','MX-CAM')"
#     python3 -c "import json; print('\n'.join(s['c'] for s in json.load(open('site/data/data.json'))['species']))"
#   } | sort -u > /tmp/codes.txt
#   Rscript pipeline/peninsula_tree.R /tmp/codes.txt data/reference/peninsula_tree.nwk
suppressMessages(library(clootl))
args <- commandArgs(TRUE)
codes <- readLines(args[1])
# Willet was split after the 2025 taxonomy: the export maps willet2 and willet3 to willet1
codes <- union(codes, "willet1")
tax <- taxonomyGet(taxonomy_year = 2025)
keep <- intersect(codes, tax$SPECIES_CODE)
message(length(keep), " of ", length(codes), " codes in the clootl 2025 taxonomy; missing: ",
        paste(setdiff(codes, tax$SPECIES_CODE), collapse = " "))
tr <- extractTree(species = keep, label_type = "code", taxonomy_year = 2025, version = "1.7")
tr$node.label <- NULL
tr$edge.length <- round(tr$edge.length, 3)
ape::write.tree(tr, args[2])
